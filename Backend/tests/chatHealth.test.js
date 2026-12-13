import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import app from "../server.js";
import { createApp } from "../../../Evermore-AI-Assistant/evermore-assistant/src/server.js";

const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => {
  resolve(`http://127.0.0.1:${server.address().port}`);
}));

const originalUrl = process.env.ASSISTANT_CHAT_URL;
const storeServer = createServer(app);
let modelCalls = 0;
const unexpected = () => { throw new Error("Health check performed work"); };
const assistantServer = createServer(createApp({
  catalogueAdapter: { searchProducts: unexpected, getProductById: unexpected },
  sessionStore: new Proxy({}, { get: unexpected }),
  generateContent: () => { modelCalls++; return unexpected(); },
}));
const seen = [];
let response;
const stub = createServer((req, res) => {
  seen.push({ method: req.method, url: req.url, headers: req.headers });
  res.writeHead(response.status, response.headers);
  res.end(response.body);
});
let healthUrl, assistantUrl, stubUrl;

before(async () => {
  const [store, assistant, fixture] = await Promise.all([storeServer, assistantServer, stub].map(listen));
  healthUrl = `${store}/api/chat/health`;
  assistantUrl = assistant;
  stubUrl = fixture;
});

after(async () => {
  if (originalUrl === undefined) delete process.env.ASSISTANT_CHAT_URL;
  else process.env.ASSISTANT_CHAT_URL = originalUrl;
  await Promise.all([storeServer, assistantServer, stub].map((server) => new Promise((resolve) => server.close(resolve))));
});

test("health reaches the real assistant handler with zero model, inventory, or session activity", async () => {
  process.env.ASSISTANT_CHAT_URL = `${assistantUrl}/chat`;
  const result = await fetch(healthUrl);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.deepEqual(await result.json(), { status: "ok" });
  assert.equal(modelCalls, 0);
});

test("health probes use a fixed GET path and forward no caller credentials", async () => {
  process.env.ASSISTANT_CHAT_URL = `${stubUrl}/nested/chat?secret=example#unused`;
  response = { status: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({
    status: "ok", service: "evermore-assistant", private: "example-private-host",
  }) };
  const result = await fetch(healthUrl, { headers: { Authorization: "Bearer example", Cookie: "id=example", "X-Internal-Key": "example" } });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { status: "ok" });
  assert.equal(seen.at(-1).method, "GET");
  assert.equal(seen.at(-1).url, "/health");
  for (const header of ["authorization", "cookie", "x-internal-key"]) assert.equal(seen.at(-1).headers[header], undefined);
});

test("unhealthy, malformed, unexpected, and redirected upstream responses produce the same public 503", async () => {
  const headers = { "Content-Type": "application/json" };
  for (const fixture of [
    { status: 503, headers, body: '{"status":"ok","service":"evermore-assistant"}' },
    { status: 200, headers, body: '{"status":"ok","service":"other"}' },
    { status: 200, headers, body: '{"status":"degraded","service":"evermore-assistant"}' },
    { status: 200, headers, body: '{invalid' },
    { status: 200, headers: { "Content-Type": "text/html" }, body: '<h1>Waking up</h1>' },
    { status: 302, headers: { Location: `${stubUrl}/redirected` } },
  ]) {
    response = fixture;
    const result = await fetch(healthUrl);
    assert.equal(result.status, 503);
    assert.deepEqual(await result.json(), { status: "unavailable" });
  }
  assert.equal(seen.some(({ url }) => url === "/redirected"), false);
  for (const badUrl of ["invalid", "file:///chat", "http://user:password@127.0.0.1/chat"]) {
    process.env.ASSISTANT_CHAT_URL = badUrl;
    const result = await fetch(healthUrl);
    assert.equal(result.status, 503);
    assert.deepEqual(await result.json(), { status: "unavailable" });
  }
});

test("health applies the route rate limit before issuing another probe", async () => {
  process.env.ASSISTANT_CHAT_URL = `${stubUrl}/chat`;
  response = { status: 200, headers: { "Content-Type": "application/json" }, body: '{"status":"ok","service":"evermore-assistant"}' };
  let result;
  for (let i = 0; i <= 20; i++) {
    result = await fetch(healthUrl);
    await result.text();
    if (result.status === 429) break;
    assert.equal(result.status, 200);
  }
  assert.equal(result.status, 429);
  const requestCount = seen.length;
  assert.equal((await fetch(healthUrl)).status, 429);
  assert.equal(seen.length, requestCount);
});
