import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { createMongoChatSessionStore } from "../services/chatSessionStore.js";
import chatRoutes, { rotateUserChatSession } from "../routes/chatRoutes.js";
import authRoutes from "../routes/authRoutes.js";
import User from "../models/User.js";
import { createApp as createAssistantApp } from "../../../Evermore-AI-Assistant/evermore-assistant/src/server.js";
import { SAMPLE_CATALOGUE } from "../../../Evermore-AI-Assistant/evermore-assistant/src/catalogue.js";

let mongo;
before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { ip: "127.0.0.1" } });
});
after(async () => {
  await mongo?.stop();
});

function storeFor(t, dbName, options = {}) {
  const store = createMongoChatSessionStore({ uri: mongo.getUri(), dbName, ...options });
  t.after(() => store.close());
  return store;
}

function turn(text) {
  return [{ role: "user", parts: [{ text }] }, { role: "model", parts: [{ text: "Checked catalogue." }] }];
}

test("Mongo chat sessions preserve concurrent turns and enforce bounds, isolation, expiry and revocation", async (t) => {
  let time = Date.now();
  const options = { now: () => time, ttlMs: 60_000, maxSessions: 2 };
  const first = storeFor(t, "chat_repository", options);
  const second = storeFor(t, "chat_repository", options);
  const scope = { sessionId: "user:a:0:one", ownerId: "a", sessionEpoch: 0 };
  const sameIdWrongUser = { ...scope, ownerId: "b" };

  assert.ok((await Promise.all([
    first.saveSession(scope, { turns: turn("First message"), activeFilters: { size: "XL" } }),
    second.saveSession(scope, { turns: turn("Second message") }),
  ])).every(Boolean));
  const inspectClient = new mongoose.mongo.MongoClient(mongo.getUri());
  t.after(() => inspectClient.close());
  const indexes = await inspectClient.db("chat_repository").collection("chat_sessions").indexes();
  assert.ok(indexes.some((index) => index.key.expiresAt === 1 && index.expireAfterSeconds === 0));
  assert.ok(indexes.some((index) => index.key.sessionId === 1 && index.unique));
  const messages = (await second.readSession(scope)).state.history.map((item) => item.parts[0].text);
  assert.ok(messages.includes("First message") && messages.includes("Second message"));
  assert.equal((await first.readSession(sameIdWrongUser)).blocked, true);
  assert.equal(await first.saveSession(sameIdWrongUser, { turns: turn("Other customer's message") }), false);
  assert.equal((await first.readSession({ ...scope, sessionEpoch: 1 })).blocked, true);

  for (let i = 0; i < 12; i++) {
    assert.equal(await first.saveSession(scope, { turns: turn("turn " + i + " sample@example.com") }), true);
  }
  const capped = (await second.readSession(scope)).state.history;
  assert.equal(capped.length, 20);
  assert.match(capped.at(-2).parts[0].text, /turn 11 \[redacted email\]/);
  assert.doesNotMatch(JSON.stringify(capped), /sample@example\.com|First message/);
  assert.equal(await first.rotateEpoch("a"), 1);
  assert.equal(await second.getEpoch("a"), 1);

  const current = { sessionId: "user:a:1:two", ownerId: "a", sessionEpoch: 1 };
  await first.saveSession(current, { turns: turn("new epoch") });
  const guest = { sessionId: "guest:one", ownerId: null, sessionEpoch: 0 };
  await first.saveSession(guest, { turns: turn("guest turn") });
  assert.equal((await second.readSession(scope)).state, undefined, "Oldest session was evicted");
  await second.revokeSession(guest, time + options.ttlMs);
  assert.equal((await first.readSession(guest)).blocked, true);
  assert.equal(await first.saveSession(guest, { turns: turn("late turn") }), false);
  time += 60_000;
  assert.equal((await second.readSession(current)).blocked, true);
  assert.equal(await second.saveSession(current, { turns: turn("expired turn") }), false);
});

test("Phase 10 reserves model budget atomically across stores, counts actual calls, and enforces session scope", async (t) => {
  const first = storeFor(t, "chat_budget");
  const second = storeFor(t, "chat_budget");
  const scope = { sessionId: "budget-test", ownerId: "customer-a", sessionEpoch: 0 };
  const other = { ...scope, ownerId: "customer-b" };
  const stores = [first, second];
  const grants = await Promise.all(stores.map((store) => store.reserveModelCalls(scope, 4, 5)));
  assert.deepEqual([...grants].sort(), [1, 4]);
  assert.equal(await second.reserveModelCalls(scope, 4, 5), 0);
  assert.equal(await second.reserveModelCalls(other, 4, 5), 0);
  await Promise.all(stores.map((store, i) => store.settleModelCalls(scope, grants[i], 1)));
  assert.equal((await second.readSession(scope)).state.geminiCalls, 2);
  assert.equal(await second.reserveModelCalls(scope, 4, 5), 3);
  await second.settleModelCalls(scope, 3, 3);
  assert.equal((await first.readSession(scope)).state.geminiCalls, 5);
  assert.equal(await first.reserveModelCalls(scope, 4, 5), 0);
  await second.revokeSession(scope, Date.now() + 60_000);
  assert.equal(await first.reserveModelCalls(scope, 4, 5), 0);
});

async function listen(t, app) {
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return "http://127.0.0.1:" + server.address().port;
}

function offlineModel({ contents, config }) {
  const last = contents.at(-1).parts[0];
  if (last.functionResponse) {
    const { product, requestedSize, quantity } = last.functionResponse.response;
    return { text: product.name + " in size " + requestedSize + " has " + quantity + " left." };
  }
  const selected = /selectedProductId:\s*([^\n]+)/.exec(config.systemInstruction)?.[1];
  if (/how many are left/i.test(last.text)) {
    assert.equal(selected, "oxford-shirt", "Expected managed state to survive switching instances");
    assert.equal(contents.some((entry) => entry.parts[0].text?.includes("Oxford Shirt in XL")), true);
  } else {
    assert.match(last.text, /Oxford Shirt in XL/);
  }
  return { functionCalls: [{ name: "check_variant_stock", args: { productId: "oxford-shirt", size: "XL" } }] };
}

function mockEnv(t, name, value) {
  const old = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (old === undefined) delete process.env[name];
    else process.env[name] = old;
  });
}

test("Store-managed sessions survive swapping both services, revoke guest resets and isolate logout across instances", async (t) => {
  const first = storeFor(t, "chat_services");
  const second = storeFor(t, "chat_services");
  const key = "isolated-loopback-chat-key";
  const jwtSecret = "isolated-test-jwt-secret";
  mockEnv(t, "EVERMORE_INTERNAL_API_KEY", key);
  mockEnv(t, "JWT_SECRET", jwtSecret);
  t.mock.method(User, "findById", async (id) => ({ _id: id, role: "customer" }));

  const assistantApp = () => createAssistantApp({
    catalogue: SAMPLE_CATALOGUE, sessionMode: "backend", internalApiKey: key, generateContent: offlineModel,
  });
  const assistantUrls = [
    await listen(t, assistantApp()) + "/chat",
    await listen(t, assistantApp()) + "/chat",
  ];
  mockEnv(t, "ASSISTANT_CHAT_URL", assistantUrls[0]);
  const backendApp = (store) => {
    const app = express();
    app.locals.chatSessionStore = store;
    app.use(express.json());
    app.use("/api/chat", chatRoutes);
    app.use("/api/auth", authRoutes);
    return app;
  };
  const a = await listen(t, backendApp(first));
  const b = await listen(t, backendApp(second));
  async function post(base, path, body, token) {
    process.env.ASSISTANT_CHAT_URL = base === a ? assistantUrls[0] : assistantUrls[1];
    const response = await fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 200);
    return (await response.json()).data;
  }
  const start = await post(a, "/api/chat", { message: "Is the Oxford Shirt in XL?" });
  assert.equal(start.products[0].id, "oxford-shirt");
  assert.equal(start.conversation, undefined, "The persisted history must not be returned to the browser");
  await first.close();
  const resumed = await post(b, "/api/chat", { sessionId: start.sessionId, message: "How many are left?" });
  assert.match(resumed.reply, /Oxford Shirt.*3 left/);
  await post(b, "/api/chat/rotate", { sessionId: resumed.sessionId });
  const staleGuest = await post(a, "/api/chat", { sessionId: resumed.sessionId, message: "How many are left?" });
  assert.match(staleGuest.reply, /which product/i);

  const userId = "p8-customer";
  const token = jwt.sign({ userId }, jwtSecret, { expiresIn: "5m" });
  const userChatId = await rotateUserChatSession(userId, first);
  const own = await post(a, "/api/chat", { sessionId: userChatId, message: "Is the Oxford Shirt in XL?" }, token);
  const otherToken = jwt.sign({ userId: "other-customer" }, jwtSecret, { expiresIn: "5m" });
  const other = await post(b, "/api/chat", { sessionId: own.sessionId, message: "How many are left?" }, otherToken);
  assert.match(other.reply, /which product/i);
  await post(b, "/api/auth/logout", {}, token);
  const staleOwner = await post(a, "/api/chat", { sessionId: own.sessionId, message: "How many are left?" }, token);
  assert.match(staleOwner.reply, /which product/i);

  const failedStore = { persistent: true, async readSession() { throw new Error("simulated database outage"); } };
  const outage = await listen(t, backendApp(failedStore));
  const lost = await post(outage, "/api/chat", { sessionId: start.sessionId, message: "How many are left?" });
  assert.equal(lost.contextLost, true);
  assert.match(lost.reply, /earlier conversation context is unavailable.*which product/i);
  assert.deepEqual(lost.products, []);

  const active = await post(b, "/api/chat", { message: "Is the Oxford Shirt in XL?" });
  const failedWrite = await listen(t, backendApp({
    ...second,
    async saveSession() { throw new Error("simulated write failure"); },
  }));
  const writeLoss = await post(failedWrite, "/api/chat", {
    sessionId: active.sessionId,
    message: "What is your return policy?",
  });
  assert.equal(writeLoss.contextLost, true);
  assert.notEqual(writeLoss.sessionId, active.sessionId);
  const afterRecovery = await post(b, "/api/chat", {
    sessionId: writeLoss.sessionId,
    message: "How many are left?",
  });
  assert.match(afterRecovery.reply, /which product/i);
});
