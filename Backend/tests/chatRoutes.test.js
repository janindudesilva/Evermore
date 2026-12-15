import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import chatRoutes from "../routes/chatRoutes.js";
import Product from "../models/Product.js";

const ASSISTANT_URL = "http://assistant.test/chat";

function verifiedInventory(referenceId = "6a86cc3803d64177b7871b76", quantity = 8) {
  return {
    route: "PRODUCT",
    verified: true,
    verification: {
      version: 1, catalogueFactsVerified: true, hardConstraints: "PASS", operationComplete: true,
      evidenceAvailable: true, eligible: true, operation: "lookup", scope: { hard: {}, currency: "USD" },
      ...(referenceId === "search_products" ? { facts: [], absence: { status: "NO_MATCHES", complete: true } } : {
        facts: [{ id: referenceId, name: "Oxford Shirt", price: 78, color: "cream", category: "shirt",
          sizes: ["XS", "S", "M", "L", "XL"], url: "/products/" + referenceId, stock: { XL: quantity } }],
      }),
    },
    evidenceRecords: [{
      type: "inventory",
      source: "evermore_catalogue_tool",
      referenceId,
      timestamp: "2026-12-08T00:00:00Z",
    }],
  };
}

async function withChatServer(assistantHandler, run) {
  const originalFetch = globalThis.fetch;
  const prevAssistantUrl = process.env.ASSISTANT_CHAT_URL;
  process.env.ASSISTANT_CHAT_URL = ASSISTANT_URL;

  let assistantCalls = 0;
  const recordedRequests = [];

  globalThis.fetch = async (url, options) => {
    if (String(url) === ASSISTANT_URL) {
      assistantCalls += 1;
      recordedRequests.push({ url: String(url), options });
      return assistantHandler(url, options);
    }
    return originalFetch(url, options);
  };

  const app = express();
  app.use(express.json());
  app.use("/api/chat", chatRoutes);

  const server = await new Promise((resolve) => {
    const srv = app.listen(0, "127.0.0.1", () => resolve(srv));
  });

  const { port } = server.address();
  const postChat = async (body, headers = {}) => {
    const resp = await originalFetch(`http://127.0.0.1:${port}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    return { status: resp.status, json: await resp.json() };
  };

  try {
    await run({
      postChat,
      getAssistantCalls: () => assistantCalls,
      getRecordedRequests: () => recordedRequests,
    });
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

test("Chat Routes — 'Cancel my Amazon order' redirects without calling assistant", async () => {
  await withChatServer(
    async () => {
      throw new Error("Assistant should not have been called");
    },
    async ({ postChat, getAssistantCalls }) => {
      const { status, json } = await postChat({ message: "Cancel my Amazon order" });

      assert.equal(status, 200);
      assert.equal(getAssistantCalls(), 0);
      assert.equal(json.data.action, "REDIRECT");
      assert.equal(json.data.requiresAuth, false);
      assert.equal(json.data.verified, false);
      assert.deepEqual(json.data.products, []);
      assert.equal(
        json.data.reply,
        "For an Amazon order, open Your Orders in your Amazon account to check your cancellation options. Evermore can only help with Evermore orders."
      );
      assert.ok(json.data.sessionId);
    }
  );
});

test("Chat Routes — 'Track my Evermore order' while signed out requires auth without calling assistant", async () => {
  await withChatServer(
    async () => {
      throw new Error("Assistant should not have been called");
    },
    async ({ postChat, getAssistantCalls }) => {
      const { status, json } = await postChat({ message: "Track my Evermore order" });

      assert.equal(status, 200);
      assert.equal(getAssistantCalls(), 0);
      assert.equal(json.data.action, "AUTH_REQUIRED");
      assert.equal(json.data.requiresAuth, true);
      assert.equal(json.data.verified, false);
      assert.deepEqual(json.data.products, []);
      assert.ok(json.data.sessionId);
    }
  );
});

test("Chat Routes — Shopping flow calls assistant and formats in-stock product card", async () => {
  await withChatServer(
    async () =>
      new Response(
        JSON.stringify({
          reply: "Yes, the Oxford Shirt in cream is available in XL for $78, with 8 in stock.",
          ...verifiedInventory(),
          products: [
            {
              id: "6a86cc3803d64177b7871b76",
              name: "Oxford Shirt",
              price: 78,
              color: "cream",
              sizes: ["XS", "S", "M", "L", "XL"],
              url: "/products/6a86cc3803d64177b7871b76",
              stock: { XL: 8 },
            },
          ],
          toolCalls: [
            {
              name: "check_variant_stock",
              args: { productId: "oxford-shirt", size: "XL" },
              status: "IN_STOCK",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      ),
    async ({ postChat, getAssistantCalls, getRecordedRequests }) => {
      const { status, json } = await postChat({
        message: "Is the Oxford Shirt available in XL?",
        sessionId: "shopper-test-1",
      });

      assert.equal(status, 200);
      assert.equal(getAssistantCalls(), 1);
      const forwardedBody = JSON.parse(getRecordedRequests()[0].options.body);
      assert.equal(forwardedBody.message, "Is the Oxford Shirt available in XL?");
      assert.ok(forwardedBody.sessionId.startsWith("guest:"));
      assert.ok(json.data.sessionId.includes("."));
      assert.equal(json.data.action, "IN_STOCK");
      assert.equal(json.data.verified, true);
      assert.equal(json.data.products.length, 1);
      assert.equal(json.data.products[0].status, "XL · 8 in stock");
    }
  );
});

test("Chat Routes — 'Can I order the Oxford Shirt in XL?' reaches stubbed assistant while signed out", async () => {
  await withChatServer(
    async () =>
      new Response(
        JSON.stringify({
          reply: "Yes, the Oxford Shirt in cream is available in XL for $78, with 8 in stock.",
          ...verifiedInventory(),
          products: [
            {
              id: "6a86cc3803d64177b7871b76",
              name: "Oxford Shirt",
              price: 78,
              color: "cream",
              sizes: ["XS", "S", "M", "L", "XL"],
              url: "/products/6a86cc3803d64177b7871b76",
              stock: { XL: 8 },
            },
          ],
          toolCalls: [
            {
              name: "check_variant_stock",
              args: { productId: "oxford-shirt", size: "XL" },
              status: "IN_STOCK",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      ),
    async ({ postChat, getAssistantCalls }) => {
      const { status, json } = await postChat({
        message: "Can I order the Oxford Shirt in XL?",
      });

      assert.equal(status, 200);
      assert.equal(getAssistantCalls(), 1);
      assert.notEqual(json.data.action, "AUTH_REQUIRED");
      assert.equal(json.data.action, "IN_STOCK");
      assert.equal(json.data.verified, true);
      assert.equal(json.data.products[0].status, "XL · 8 in stock");
    }
  );
});

test("Chat Routes — 'What is your return policy?' reaches stubbed assistant without signing in", async () => {
  await withChatServer(
    async () =>
      new Response(
        JSON.stringify({
          reply: "Evermore accepts unworn returns with tags within 30 days of delivery.",
          products: [],
          toolCalls: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      ),
    async ({ postChat, getAssistantCalls }) => {
      const { status, json } = await postChat({
        message: "What is your return policy?",
      });

      assert.equal(status, 200);
      assert.equal(getAssistantCalls(), 1);
      assert.notEqual(json.data.action, "AUTH_REQUIRED");
      assert.equal(Boolean(json.data.requiresAuth), false);
      assert.equal(
        json.data.reply,
        "Evermore accepts unworn returns with tags within 30 days of delivery."
      );
    }
  );
});

test("Chat Routes — Second turn with stock 3 shows 3 in reply and card", async () => {
  await withChatServer(
    async () =>
      new Response(
        JSON.stringify({
          reply: "Yes, the Oxford Shirt (cream) is in stock in size XL — 3 left ($78).",
          ...verifiedInventory(undefined, 3),
          products: [
            {
              id: "6a86cc3803d64177b7871b76",
              name: "Oxford Shirt",
              price: 78,
              color: "cream",
              sizes: ["XS", "S", "M", "L", "XL"],
              url: "/products/6a86cc3803d64177b7871b76",
              stock: { XL: 3 },
            },
          ],
          toolCalls: [
            {
              name: "check_variant_stock",
              args: { productId: "oxford-shirt", size: "XL" },
              status: "IN_STOCK",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      ),
    async ({ postChat }) => {
      const { status, json } = await postChat({
        message: "Is the Oxford Shirt available in XL?",
        sessionId: "shopper-turn-2",
      });

      assert.equal(status, 200);
      assert.match(json.data.reply, /\b3\b/);
      assert.equal(json.data.action, "IN_STOCK");
      assert.equal(json.data.verified, true);
      assert.equal(json.data.products.length, 1);
      assert.equal(json.data.products[0].status, "XL · 3 in stock");
    }
  );
});

test("Chat Routes — BACKEND_UNAVAILABLE hides stock card and verified badge", async () => {
  await withChatServer(
    async () =>
      new Response(
        JSON.stringify({
          reply: "The quantity couldn’t be confirmed right now because the inventory service timed out or is unavailable.",
          products: [],
          toolCalls: [
            {
              name: "check_variant_stock",
              args: { productId: "oxford-shirt", size: "XL" },
              status: "BACKEND_UNAVAILABLE",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      ),
    async ({ postChat }) => {
      const { status, json } = await postChat({
        message: "Is the Oxford Shirt available in XL?",
        sessionId: "shopper-turn-2-unavailable",
      });

      assert.equal(status, 200);
      assert.match(json.data.reply, /couldn[’']t be confirmed/i);
      assert.equal(json.data.action, "BACKEND_UNAVAILABLE");
      assert.equal(json.data.verified, false);
      assert.deepEqual(json.data.products, []);
    }
  );
});

test("Chat Routes — 'Only show me ones available in XL' shows Cream · XL · 8 in stock", async () => {
  await withChatServer(
    async () =>
      new Response(
        JSON.stringify({
          reply: "Available in XL: Oxford Shirt.",
          ...verifiedInventory(),
          products: [
            {
              id: "6a86cc3803d64177b7871b76",
              name: "Oxford Shirt",
              price: 78,
              color: "cream",
              sizes: ["XS", "S", "M", "L", "XL"],
              url: "/products/6a86cc3803d64177b7871b76",
              stock: { XL: 8 },
            },
          ],
          toolCalls: [
            {
              name: "search_products",
              args: { category: "shirt", size: "XL" },
              status: "FOUND",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      ),
    async ({ postChat }) => {
      const { status, json } = await postChat({
        message: "Only show me ones available in XL",
        sessionId: "shopper-xl-filter",
      });

      assert.equal(status, 200);
      assert.equal(json.data.action, "FOUND");
      assert.equal(json.data.verified, true);
      assert.equal(json.data.products.length, 1);
      assert.equal(json.data.products[0].color, "cream");
      assert.equal(json.data.products[0].status, "XL · 8 in stock");
    }
  );
});

test("Chat Routes — COLOR_MISMATCH and OUT_OF_STOCK hide product cards", async () => {
  await withChatServer(
    async (_url, options) => {
      const { message } = JSON.parse(options.body);
      if (message.includes("blue")) {
        const proof = verifiedInventory("oxford-shirt");
        proof.verification.absence = { status: "COLOR_MISMATCH" };
        return new Response(
          JSON.stringify({
            reply: "Oxford Shirt is offered in cream, not blue.",
            ...proof,
            products: [],
            toolCalls: [
              {
                name: "check_variant_stock",
                args: { productId: "oxford-shirt", color: "blue" },
                status: "COLOR_MISMATCH",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      const proof = verifiedInventory("oxford-shirt");
      proof.verification.absence = { status: "OUT_OF_STOCK", requestedSize: "XS" };
      proof.verification.facts[0].stock.XS = 0;
      return new Response(
        JSON.stringify({
          reply: "Oxford Shirt in XS is sold out.",
          ...proof,
          products: [],
          toolCalls: [
            {
              name: "check_variant_stock",
              args: { productId: "oxford-shirt", size: "XS" },
              status: "OUT_OF_STOCK",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    },
    async ({ postChat }) => {
      const colorRes = await postChat({
        message: "Does the Oxford Shirt come in blue?",
        sessionId: "shopper-unavailable-1",
      });
      assert.equal(colorRes.status, 200);
      assert.equal(colorRes.json.data.action, "COLOR_MISMATCH");
      assert.deepEqual(colorRes.json.data.products, []);

      const stockRes = await postChat({
        message: "Is the Oxford Shirt available in XS?",
        sessionId: "shopper-unavailable-2",
      });
      assert.equal(stockRes.status, 200);
      assert.equal(stockRes.json.data.action, "OUT_OF_STOCK");
      assert.deepEqual(stockRes.json.data.products, []);
    }
  );
});

test("Chat Routes — stock status alone cannot verify a rejected reply or a card without evidence", async () => {
  await withChatServer(
    async (_url, options) => {
      const { message } = JSON.parse(options.body);
      return new Response(JSON.stringify({
        ...verifiedInventory("oxford-shirt"),
        verified: message.includes("unproven card"),
        reply: "Unverified Product has 10 left.",
        products: [{ id: "unproven", name: "Unverified Product", price: 45 }],
        toolCalls: [{ name: "check_variant_stock", args: { size: "XL" }, status: "IN_STOCK" }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
    async ({ postChat }) => {
      for (const message of ["Check this rejected reply", "Check this unproven card"]) {
        const { status, json } = await postChat({ message });
        assert.equal(status, 200);
        assert.equal(json.data.verified, false);
        assert.equal(json.data.action, "UNCONFIRMED");
        assert.match(json.data.reply, /don't have confirmed information/i);
        assert.doesNotMatch(json.data.reply, /10 left/);
        assert.deepEqual(json.data.products, []);
        assert.equal(json.data.evidenceRecords[0].type, "route");
      }
    }
  );
});

test("Chat Routes — a negative catalogue badge requires evidence from the actual no-match lookup", async () => {
  await withChatServer(
    async (_url, options) => {
      const reportedComplete = JSON.parse(options.body).message.includes("trousers");
      const proof = reportedComplete ? verifiedInventory("search_products") : verifiedInventory("unrelated-jacket");
      if (reportedComplete) proof.evidenceRecords[0].type = "catalogue";
      return Response.json({ ...proof, products: [], reply: "No items match that category.",
        toolCalls: [{ name: "search_products", status: "NO_MATCHES" }] });
    },
    async ({ postChat }) => {
      const unconfirmed = await postChat({ message: "Do you have dresses?" });
      assert.equal(unconfirmed.json.data.verified, false);
      assert.equal(unconfirmed.json.data.action, "UNCONFIRMED");
      assert.doesNotMatch(unconfirmed.json.data.reply, /no items match/i);
      const confirmed = await postChat({ message: "Do you have trousers?" });
      assert.equal(confirmed.json.data.verified, true);
      assert.equal(confirmed.json.data.action, "NO_MATCHES");
      assert.deepEqual(confirmed.json.data.products, []);
    }
  );
});

test("the catalogue accepts a blouse independently of its merchandising category", () => {
  const blouse = new Product({ name: "Marisol Blouse", price: 85, category: "New Arrivals", type: "blouse" });
  assert.equal(blouse.validateSync(), undefined);
});

test("Chat Routes — low-confidence catalogue queries keep the assistant's clarification", async () => {
  await withChatServer(
    () => Response.json({ route: "PRODUCT", verified: false, clarification: true, products: [],
      reply: "Which Evermore product or garment type would you like me to check?",
      toolCalls: [{ name: "search_products", status: "NO_MATCHES" }] }),
    async ({ postChat }) => {
      const { json } = await postChat({ message: "Do you have blxzz?" });
      assert.equal(json.data.action, "CLARIFICATION_NEEDED");
      assert.match(json.data.reply, /which evermore product/i);
      assert.equal(json.data.verified, false);
    }
  );
});
