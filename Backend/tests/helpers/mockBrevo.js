import assert from "node:assert/strict";

export function mockBrevo(t, respond = () => Response.json({ messageId: "<fixture-delivery@sender.test>" }, { status: 201 })) {
  const config = {
    BREVO_API_KEY: "fixture-sending-key",
    NEWSLETTER_FROM_EMAIL: "journal@sender.test",
    NEWSLETTER_PUBLIC_URL: "https://storefront.test",
  };
  for (const [name, value] of Object.entries(config)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }

  const requests = [];
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const endpoint = new URL(url);
    if (endpoint.hostname === "127.0.0.1") return originalFetch(url, options);
    assert.equal(endpoint.href, "https://api.brevo.com/v3/smtp/email");
    assert.equal(options.method, "POST");
    assert.equal(new Headers(options.headers).get("api-key"), "fixture-sending-key");
    const email = JSON.parse(options.body);
    const link = new URL(/href="([^"]+)"/.exec(email.htmlContent)[1]);
    requests.push({ ...email, link, token: new URLSearchParams(link.hash.slice(1)).get("token") });
    return respond(requests.length);
  });
  return requests;
}
