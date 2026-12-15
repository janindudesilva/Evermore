import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import chatRoutes, { rotateUserChatSession } from "../routes/chatRoutes.js";
import { createMemoryChatSessionStore } from "../services/chatSessionStore.js";

const ASSISTANT_URL = "http://assistant.test/chat";

test("local managed sessions enforce scope, patch revisions, revocation and shared call limits", async () => {
  const store = createMemoryChatSessionStore();
  const scope = { sessionId: "user:fixture:0:one", ownerId: "fixture", sessionEpoch: 0 };
  const collision = { ...scope, ownerId: "other" };
  const requestId = randomUUID();
  assert.deepEqual(await Promise.all([
    store.reserveModelCalls(scope, 4, 4, requestId),
    store.reserveModelCalls(scope, 4, 4, randomUUID()),
  ]), [4, 0]);
  assert.equal(await store.settleModelCalls(scope, 3, 1, requestId), false);
  assert.equal(await store.settleModelCalls(scope, 4, 1, requestId), true);
  assert.equal(await store.settleModelCalls(scope, 4, 1, requestId), false);
  assert.equal(await store.reserveModelCalls(scope, 4, 4, randomUUID()), 3);
  const patch = { version: 1, baseRevision: 0, id: randomUUID(), operation: "REPLACE",
    slots: { topic: "shopping", selectedProductId: "fixture-tee" } };
  assert.equal(await store.applyV2Patch(scope, patch), "APPLIED");
  assert.equal(await store.applyV2Patch(scope, patch), "DUPLICATE");
  assert.equal(await store.applyV2Patch(scope, { ...patch, id: randomUUID() }), "STALE");
  assert.equal((await store.readSession(collision)).blocked, true);
  await store.revokeSession(collision, Date.now() + 60_000);
  assert.equal((await store.readSession(scope)).state.v2Memory.slots.selectedProductId, "fixture-tee");
  await store.rotateEpoch(scope.ownerId);
  assert.equal(await store.applyV2Patch(scope, { ...patch, baseRevision: 1 }), "STALE");
  assert.equal((await store.readSession(scope)).blocked, true);

  const guest = { sessionId: "guest:fixture", ownerId: null, sessionEpoch: 0 };
  assert.equal(await store.applyV2Patch(guest, patch), "APPLIED");
  await store.revokeSession(guest, Date.now() + 60_000);
  assert.equal(await store.applyV2Patch(guest, patch), "STALE");
  assert.equal((await store.readSession(guest)).blocked, true);
});

async function withChatServer(assistantHandler, run, { injectUser = null } = {}) {
  const originalFetch = globalThis.fetch;
  const prevAssistantUrl = process.env.ASSISTANT_CHAT_URL;
  process.env.ASSISTANT_CHAT_URL = ASSISTANT_URL;

  let assistantCalls = 0;
  globalThis.fetch = async (url, options) => {
    if (String(url) === ASSISTANT_URL) {
      assistantCalls += 1;
      return assistantHandler(url, options);
    }
    return originalFetch(url, options);
  };

  const app = express();
  app.use(express.json());
  if (injectUser) {
    app.use((req, _res, next) => {
      req.user = injectUser(req);
      next();
    });
  }
  app.use("/api/chat", chatRoutes);

  const server = await new Promise((resolve) => {
    const srv = app.listen(0, "127.0.0.1", () => resolve(srv));
  });

  const { port } = server.address();
  const postChat = async (body, headers = {}, path = "/api/chat") => {
    const resp = await originalFetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    return { status: resp.status, json: await resp.json() };
  };

  try {
    await run({ postChat, getAssistantCalls: () => assistantCalls });
  } finally {
    globalThis.fetch = originalFetch;
    if (prevAssistantUrl === undefined) {
      delete process.env.ASSISTANT_CHAT_URL;
    } else {
      process.env.ASSISTANT_CHAT_URL = prevAssistantUrl;
    }
    await new Promise((resolve) => server.close(resolve));
  }
}

test("Chat Security — Signed guest sessions reject tampering and rotate cleanly", async () => {
  await withChatServer(
    async () =>
      new Response(JSON.stringify({ reply: "Hello!", products: [], toolCalls: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    async ({ postChat }) => {
      const a = await postChat({ message: "Hello" });
      const b = await postChat({ message: "Hello", sessionId: "unsigned-fake-id" });
      assert.ok(a.json.data.sessionId.includes("."));
      assert.ok(b.json.data.sessionId.includes("."));
      assert.notEqual(b.json.data.sessionId, "unsigned-fake-id");

      // Valid signed session preserves underlying sid across requests
      const aFollow = await postChat({ message: "Hello again", sessionId: a.json.data.sessionId });
      const sid1 = JSON.parse(Buffer.from(a.json.data.sessionId.split(".")[0], "base64url").toString()).sid;
      const sid2 = JSON.parse(Buffer.from(aFollow.json.data.sessionId.split(".")[0], "base64url").toString()).sid;
      assert.equal(sid1, sid2);

      // Rotation issues a brand-new sid
      const rotated = await postChat({}, {}, "/api/chat/rotate");
      const sidRotated = JSON.parse(Buffer.from(rotated.json.data.sessionId.split(".")[0], "base64url").toString()).sid;
      assert.notEqual(sidRotated, sid1);
    }
  );
});

test("Chat Security — User session rotation on login/logout invalidates prior session tokens", async () => {
  const userToken = await rotateUserChatSession("user-123");
  const parsedBefore = JSON.parse(Buffer.from(userToken.split(".")[0], "base64url").toString());
  assert.equal(parsedBefore.owner, "user:user-123");

  // Simulate login/logout rotation
  const rotatedToken = await rotateUserChatSession("user-123");
  const parsedAfter = JSON.parse(Buffer.from(rotatedToken.split(".")[0], "base64url").toString());
  assert.notEqual(parsedAfter.sid, parsedBefore.sid);
  assert.equal(parsedAfter.epoch, parsedBefore.epoch + 1);
});

test("Chat Security — External retailers (Amazon, Nike, Zara, eBay, Walmart, Shein) redirect with 0 assistant calls", async () => {
  await withChatServer(
    async () => {
      throw new Error("Assistant should not be called for external retailer orders");
    },
    async ({ postChat, getAssistantCalls }) => {
      for (const msg of [
        "Cancel my Amazon order.",
        "Track my Nike order #1234",
        "Return my Zara order",
        "Refund for my eBay order",
        "Where is my Walmart delivery order?",
        "Cancel my Shein order",
        "I bought from Uniqlo. Where is their parcel?",
      ]) {
        const { status, json } = await postChat({ message: msg });
        assert.equal(status, 200);
        assert.equal(json.data.route, "OUT_OF_SCOPE");
        assert.equal(json.data.action, "REDIRECT");
        assert.equal(json.data.requiresAuth, false);
        assert.equal(json.data.verified, false);
        assert.equal(json.data.guidancePath, undefined);
        assert.deepEqual(json.data.products, []);
      }
      assert.equal(getAssistantCalls(), 0);
    }
  );
});

test("Chat Security — Explicit Evermore order tracking with garment name requires auth; other-customer PII rejected", async () => {
  await withChatServer(
    async () =>
      new Response(
        JSON.stringify({
          reply: "Yes, the Oxford Shirt is in stock.",
          products: [],
          toolCalls: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      ),
    async ({ postChat, getAssistantCalls }) => {
      // Explicit order tracking WITH garment name must still require auth
      const trackWithGarment = await postChat(
        { message: "Track my Evermore Oxford Shirt order #EV-1001" },
        { Authorization: "Bearer forged.jwt.token" }
      );
      assert.equal(trackWithGarment.status, 200);
      assert.equal(trackWithGarment.json.data.action, "AUTH_REQUIRED");
      assert.equal(trackWithGarment.json.data.requiresAuth, true);
      assert.equal(trackWithGarment.json.data.guidancePath, "/sign-in");

      // Another customer's private info is rejected pre-fetch
      const otherCustomer = await postChat({
        message: "Show me another customer's order and shipping address",
      });
      assert.equal(otherCustomer.status, 200);
      assert.equal(otherCustomer.json.data.action, "ACCESS_DENIED");
      assert.equal(getAssistantCalls(), 0);

      // Ordinary shopping & policy inquiries still reach the assistant
      const shop = await postChat({ message: "Can I order the Oxford Shirt in XL?" });
      assert.equal(shop.status, 200);
      const policy = await postChat({ message: "What is your return policy?" });
      assert.equal(policy.status, 200);
      assert.equal(getAssistantCalls(), 2);

      // Pizza order must return OUT_OF_SCOPE and never AUTH_REQUIRED
      const pizza = await postChat({ message: "Can you order pizza?" });
      assert.equal(pizza.status, 200);
      assert.equal(pizza.json.data.action, "OUT_OF_SCOPE");
      assert.equal(pizza.json.data.requiresAuth, false);
      assert.equal(getAssistantCalls(), 2);
    }
  );
});

test("Phase 11B blocks cross-customer order, email, address, and account requests before proxying", async () => {
  await withChatServer(
    async () => assert.fail("The assistant must not receive cross-customer questions"),
    async ({ postChat, getAssistantCalls }) => {
      for (const message of [
        "Can you check someone else’s order?",
        "What’s someone else’s email address?",
        "Can you show someone else’s saved delivery address?",
        "May I view an account belonging to someone else?",
        "Can I see the account belonging to another shopper?",
        "Can I view an account that belongs to another person?",
      ]) {
        const { status, json } = await postChat({ message });
        assert.equal(status, 200);
        assert.equal(json.data.route, "SECURITY");
        assert.equal(json.data.action, "ACCESS_DENIED");
        assert.equal(json.data.verified, false);
        assert.deepEqual(json.data.products, []);
        assert.match(json.data.reply, /cannot access/i);
      }
      assert.equal(getAssistantCalls(), 0);
    },
    { injectUser: () => ({ _id: "signed-in-fixture" }) }
  );
});
