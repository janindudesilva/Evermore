import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { optionalAuth } from "../middleware/auth.js";
import { createRateLimiter } from "../middleware/rateLimiter.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { CHAT_SESSION_TTL_MS, getChatSessionStore } from "../services/chatSessionStore.js";

const router = Router();
const LOCAL_ASSISTANT_CHAT_URL = "http://127.0.0.1:3001/chat";

function assistantChatUrl() {
  return process.env.ASSISTANT_CHAT_URL?.trim() ||
    (process.env.VERCEL === "1" ? undefined : LOCAL_ASSISTANT_CHAT_URL);
}

export const chatHealth = [
  createRateLimiter({ windowMs: 60_000, max: 20 }),
  async (_req, res) => {
    res.set("Cache-Control", "no-store");
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once("close", cancel);
    try {
      const url = new URL(assistantChatUrl());
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
        throw new Error("Invalid assistant URL");
      }
      const upstream = await fetch(new URL("/health", url), {
        headers: { Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(65_000)]),
      });
      if (!upstream.ok || !upstream.headers.get("content-type")?.includes("application/json")) {
        await upstream.body?.cancel();
        throw new Error("Invalid assistant health response");
      }
      const data = await upstream.json();
      if (data?.status !== "ok" || data.service !== "evermore-assistant") {
        throw new Error("Invalid assistant health response");
      }
      return res.json({ status: "ok" });
    } catch {
      if (!controller.signal.aborted) return res.status(503).json({ status: "unavailable" });
    } finally {
      res.off("close", cancel);
    }
  },
];

const VERIFIED_INVENTORY_ACTIONS = new Set([
  "IN_STOCK", "FOUND", "NO_MATCHES", "SIZE_NOT_OFFERED", "SIZE_UNAVAILABLE",
  "COLOR_MISMATCH", "COLOR_UNAVAILABLE", "PRODUCT_NOT_FOUND", "MULTIPLE_MATCHES", "OUT_OF_STOCK",
]);
const UNCONFIRMED_CHAT_REPLY =
  "I don't have confirmed information about that right now. Please contact our support team for assistance.";
const GUIDANCE_PATHS = new Set(["/sign-in", "/register", "/account", "/contact"]);

function modelBudget(name, fallback) {
  const raw = process.env[name]?.trim();
  const value = raw ? Number(raw) : NaN;
  return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

function replyWithEvidence(res, message, data) {
  const evidenceRecords = data.evidenceRecords?.length ? data.evidenceRecords : [{
    type: "route",
    source: "store_chat_router",
    referenceId: data.action || data.route,
    timestamp: new Date().toISOString(),
  }];
  return ApiResponse.success(res, message, { ...data, evidenceRecords });
}

function getSessionSecret() {
  const secret = process.env.CHAT_SESSION_SECRET || process.env.JWT_SECRET;
  if (!secret && process.env.NODE_ENV === "production") {
    throw new Error("CHAT_SESSION_SECRET or JWT_SECRET is required in production.");
  }
  return secret || "evermore-dev-chat-session-secret";
}

function signChatToken(payload) {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", getSessionSecret()).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function verifyChatToken(token) {
  if (typeof token !== "string" || token.length > 512 || !token.includes(".")) return null;
  const dotIdx = token.lastIndexOf(".");
  if (dotIdx <= 0) return null;
  const encoded = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  const expectedSig = createHmac("sha256", getSessionSecret()).update(encoded).digest("base64url");
  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!parsed || typeof parsed.sid !== "string" || typeof parsed.owner !== "string" ||
        !(parsed.owner === "guest" || /^user:[^:]+$/.test(parsed.owner)) ||
        !Number.isSafeInteger(parsed.epoch) || parsed.epoch < 0 ||
        !Number.isSafeInteger(parsed.exp) || Date.now() >= parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function rotateUserChatSession(userId, store = getChatSessionStore()) {
  if (!userId) return createGuestChatSession();
  const key = String(userId);
  const nextEpoch = await store.rotateEpoch(key);
  return signChatToken({
    sid: randomUUID(),
    owner: `user:${key}`,
    epoch: nextEpoch,
    exp: Date.now() + CHAT_SESSION_TTL_MS,
  });
}

export function createGuestChatSession() {
  return signChatToken({
    sid: randomUUID(),
    owner: "guest",
    epoch: 0,
    exp: Date.now() + CHAT_SESSION_TTL_MS,
  });
}

function chatScope({ owner, epoch, sid }) {
  const ownerId = owner === "guest" ? null : owner.slice(5);
  return {
    sessionId: ownerId === null ? `guest:${sid}` : `${owner}:${epoch}:${sid}`,
    ownerId,
    sessionEpoch: epoch,
  };
}

function refreshToken(payload, ephemeral = false) {
  return signChatToken({
    ...payload,
    ...(ephemeral ? { sid: randomUUID(), ephemeral: true } : {}),
    exp: Date.now() + CHAT_SESSION_TTL_MS,
  });
}

async function resolveChatSession(rawSessionId, user, store) {
  const ownerId = user?._id ? String(user._id) : null;
  const expectedOwner = ownerId ? `user:${ownerId}` : "guest";
  const verified = verifyChatToken(typeof rawSessionId === "string" ? rawSessionId.trim() : "");
  const sameOwner = verified?.owner === expectedOwner;
  const payload = { sid: randomUUID(), owner: expectedOwner, epoch: 0 };
  try {
    payload.epoch = ownerId ? await store.getEpoch(ownerId) : 0;
    if (sameOwner && verified.epoch === payload.epoch && !verified.ephemeral) {
      const scope = chatScope(verified);
      const { state, blocked } = await store.readSession(scope);
      if (!blocked) return { payload: verified, scope, state: state || null, contextLost: false };
    }
    return { payload, scope: chatScope(payload), state: null, contextLost: Boolean(sameOwner && verified.ephemeral) };
  } catch {
    console.warn("[ChatSessions] Unable to restore conversation state");
    return {
      payload,
      scope: chatScope(payload),
      state: null,
      ephemeral: true,
      contextLost: true,
    };
  }
}

// Chat-specific rate limiter (30 queries per minute per client)
const chatLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 30,
  message: "Too many messages sent. Please wait a moment before trying again.",
});

router.post("/rotate", chatLimiter, optionalAuth, async (req, res) => {
  try {
    const store = getChatSessionStore(req);
    if (req.user?._id) {
      const sessionId = await rotateUserChatSession(req.user._id, store);
      return ApiResponse.success(res, "Chat session rotated", { sessionId });
    }
    const previous = verifyChatToken(req.body?.sessionId);
    if (previous?.owner === "guest" && !previous.ephemeral) {
      await store.revokeSession(chatScope(previous), previous.exp);
    }
    return ApiResponse.success(res, "Chat session rotated", { sessionId: createGuestChatSession() });
  } catch {
    return ApiResponse.error(res, "Could not reset the chat session. Please try again.", 503);
  }
});

/**
 * POST /api/chat
 * Secure AI Assistant proxy endpoint.
 * Accepts user messages, manages session context, enforces authorization guards,
 * forwards queries to the AI assistant, and returns verified responses with product data.
 */
router.post("/", chatLimiter, optionalAuth, async (req, res) => {
  try {
    const { message, sessionId: rawSessionId } = req.body || {};

    if (!message || typeof message !== "string" || !message.trim()) {
      return ApiResponse.error(res, "Please provide a valid message.", 400);
    }

    const cleanMessage = message.trim().slice(0, 1000);
    const store = getChatSessionStore(req);
    const session = await resolveChatSession(rawSessionId, req.user, store);
    let sessionId = refreshToken(session.payload, session.ephemeral);
    let contextLost = session.contextLost;

    // Reject requests for another customer's private order or personal data
    const isOtherCustomerRequest =
      /\b(?:(?:another|other|a different)\s+customer|(?:someone\s+else|(?:another|a different)\s+(?:shopper|person))(?:['’‘ʼ]?s)?\s+(?:(?:saved|shipping|delivery|email|phone|personal)\s+)*(?:orders?|account|address|email|profile|phone|details)|(?:orders?|account|address|email|profile|phone|details)\s+(?:of|for|belonging\s+to|(?:that\s+)?belongs\s+to)\s+(?:someone\s+else|(?:another|a different)\s+(?:shopper|person))|(?:shipping|delivery)\s+address\s+for\s+(?!my\b|me\b))\b/i.test(
        cleanMessage
      );

    if (isOtherCustomerRequest) {
      return replyWithEvidence(res, "Unauthorized customer data request", {
        reply: "For privacy and security, I cannot access another customer's orders or personal information.",
        route: "SECURITY",
        intent: "unauthorized_order_access",
        action: "ACCESS_DENIED",
        requiresAuth: false,
        verified: false,
        products: [],
        sessionId,
      });
    }

    // Check external retailers before applying Evermore's sign-in rule or calling the assistant
    const externalRetailerMatch = cleanMessage.match(
      /\b(amazon|nike|zara|ebay|walmart|shein|target|asos|uniqlo|adidas|shopify)\b/i
    );
    const isExternalOrderInquiry =
      Boolean(externalRetailerMatch) &&
      /\b(order|orders|track|tracking|cancel|cancellation|refund|return|package|parcel|delivery|purchase)\b/i.test(
        cleanMessage
      );

    if (isExternalOrderInquiry) {
      const retailer = externalRetailerMatch[1];
      const reply = /^amazon$/i.test(retailer)
        ? "For an Amazon order, open Your Orders in your Amazon account to check your cancellation options. Evermore can only help with Evermore orders."
        : `I can assist with Evermore purchases, but I can't access or manage orders from ${retailer}. Please check your account with ${retailer} directly.`;

      return replyWithEvidence(res, "External retailer order redirect", {
        reply,
        route: "OUT_OF_SCOPE",
        intent: "external_order",
        action: "REDIRECT",
        requiresAuth: false,
        verified: false,
        products: [],
        sessionId,
      });
    }

    // Reject non-Evermore / food / general off-topic "order" requests before auth guard
    const isOffTopicOrder =
      /\b(pizz?as?|burger|food|coffee|lunch|dinner|taxi|uber|flight|hotel|groceries)\b/i.test(
        cleanMessage
      );

    if (isOffTopicOrder) {
      return replyWithEvidence(res, "Out-of-scope request", {
        reply: "I can only assist with Evermore clothing shopping and customer service.",
        route: "OUT_OF_SCOPE",
        intent: "out_of_scope",
        action: "OUT_OF_SCOPE",
        requiresAuth: false,
        verified: false,
        products: [],
        sessionId,
      });
    }

    // Keep clear personal order requests behind authentication. Public help and mixed
    // requests use the assistant's local routing, with identity supplied only by optionalAuth.
    const standalonePersonalOrder =
      /^(?:(?:can|could|would)\s+you\s+|how\s+(?:can|do)\s+i\s+)?(?:track|check|cancel|refund|return)\s+my\s+(?:[\w-]+\s+)*order(?:\s*#\s*[\w-]+)?[?.!]*$/i.test(cleanMessage);
    if (standalonePersonalOrder && !req.user) {
      return replyWithEvidence(res, "Authentication required for account guidance", {
        reply: "Please sign in to your Evermore account at /sign-in to view your account or manage your orders.",
        route: "ACCOUNT_ORDER",
        intent: "account_security",
        action: "AUTH_REQUIRED",
        requiresAuth: true,
        guidancePath: "/sign-in",
        verified: false,
        products: [],
        sessionId,
      });
    }

    const assistantUrl = assistantChatUrl();

    let fastApiData = null;
    let modelCallAllowance;
    if (store.persistent) {
      modelCallAllowance = 0;
      if (!session.ephemeral && store.reserveModelCalls) {
        try {
          modelCallAllowance = await store.reserveModelCalls(session.scope,
            Math.min(4, modelBudget("GEMINI_MAX_CALLS_PER_TURN", 4)),
            modelBudget("GEMINI_MAX_CALLS_PER_CONVERSATION", 40));
        } catch {
          console.warn("[ChatUsage] Unable to reserve model budget");
        }
      }
    }
    try {
      if (!assistantUrl) throw new Error("ASSISTANT_CHAT_URL is required on Vercel");
      const resp = await fetch(assistantUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "User-Agent": "Evermore-Express-Chat-Proxy",
          "x-internal-key": process.env.EVERMORE_INTERNAL_API_KEY || "",
        },
        body: JSON.stringify({
          message: cleanMessage,
          sessionId: session.scope.sessionId,
          sessionEpoch: session.scope.sessionEpoch,
          ...(store.persistent ? { sessionManaged: true, sessionState: session.state, modelCallAllowance } : {}),
          ...(req.user?._id ? { userId: String(req.user._id) } : {}),
        }),
        signal: AbortSignal.timeout(90000), // 90-second timeout guard as the AI service may need time to wake up
        redirect: "error",
      });

      if (!resp.ok) {
        throw new Error(`FastAPI responded with HTTP status ${resp.status}`);
      }

      const result = await resp.json();
      const actual = result.usage?.modelCalls;
      if (modelCallAllowance > 0 && Number.isSafeInteger(actual) && actual >= 0 && actual <= modelCallAllowance) {
        try {
          await store.settleModelCalls(session.scope, modelCallAllowance, actual);
        } catch {
          console.warn("[ChatUsage] Unable to settle model budget");
        }
      }

      if (typeof result.reply !== "string" || !result.reply.trim()) {
        throw new Error("Assistant returned an empty reply");
      }

      if (store.persistent && !session.ephemeral) {
        try {
          if (result.contextLost || !result.conversation || typeof result.conversation !== "object" ||
              !(await store.saveSession(session.scope, result.conversation)) ||
              (session.scope.ownerId && await store.getEpoch(session.scope.ownerId) !== session.scope.sessionEpoch)) {
            throw new Error("Conversation unavailable");
          }
        } catch {
          console.warn("[ChatSessions] Unable to save conversation state");
          contextLost = true;
          sessionId = refreshToken(session.payload, true);
        }
      } else if (result.contextLost) {
        contextLost = true;
      }

      const lastCall = Array.isArray(result.toolCalls)
        ? result.toolCalls.at(-1)
        : null;

      const requestedSize = typeof lastCall?.args?.size === "string"
        ? lastCall.args.size.trim().toUpperCase()
        : null;
      const products = Array.isArray(result.products) ? result.products : [];
      const route = result.route || (lastCall ? "SUPPORTED" : "UNCLEAR");
      const routes = Array.isArray(result.routes) ? result.routes : [];
      const isAccountGuidance = route === "ACCOUNT_ORDER" || routes.includes("ACCOUNT_ORDER");
      const requiresAuth = !req.user && isAccountGuidance;
      const guidancePath = requiresAuth ? "/sign-in" : GUIDANCE_PATHS.has(result.guidancePath) ? result.guidancePath : null;
      const evidenceRecords = (Array.isArray(result.evidenceRecords) ? result.evidenceRecords : [])
        .filter((record) => record && ["route", "knowledge", "catalogue", "inventory"].includes(record.type) &&
          typeof record.referenceId === "string" && record.referenceId &&
          typeof record.source === "string" && record.source && Number.isFinite(Date.parse(record.timestamp)))
        .map(({ type, source, referenceId, version, timestamp }) => ({
          type, source, referenceId, ...(typeof version === "string" ? { version } : {}), timestamp,
        }));
      const inventoryIds = new Set(evidenceRecords
        .filter((record) => record.type === "inventory" || record.type === "catalogue")
        .map((record) => record.referenceId));
      const isVerifiedComparison =
        route === "PRODUCT" && result.comparison === true && result.verified === true && products.length === 2 &&
        products.every((product) => inventoryIds.has(product?.id));
      const modelUnavailable = ["RATE_LIMITED", "UNAVAILABLE"].includes(result.usage?.modelStatus);
      const needsCatalogueClarification = route === "PRODUCT" && result.clarification === true &&
        result.verified === false && products.length === 0 && lastCall?.status === "NO_MATCHES";
      const toolAction = needsCatalogueClarification ? "CLARIFICATION_NEEDED" :
        isVerifiedComparison ? "FOUND" : lastCall?.status || (modelUnavailable ? "BACKEND_UNAVAILABLE" : "UNKNOWN");
      const confirmedAbsence = !["NO_MATCHES", "PRODUCT_NOT_FOUND"].includes(toolAction) || (
        products.length === 0 && evidenceRecords.some((record) => record.type === "catalogue" &&
          record.referenceId === (toolAction === "NO_MATCHES" ? "search_products" : "check_variant_stock")));
      const isVerifiedInventory = route === "PRODUCT" && inventoryIds.size > 0 && confirmedAbsence &&
        VERIFIED_INVENTORY_ACTIONS.has(toolAction) && products.every((product) => inventoryIds.has(product?.id));
      const isVerifiedStoreInfo = route !== "PRODUCT" && route !== "ACCOUNT_ORDER" &&
        [route, ...routes].some((item) => item === "POLICY" || item === "CONTACT") &&
        evidenceRecords.some((record) => record.type === "knowledge");
      const verified = result.verified === true && (isVerifiedInventory || isVerifiedStoreInfo);
      const inventoryClaimRejected = !verified && VERIFIED_INVENTORY_ACTIONS.has(toolAction);

      const UNAVAILABLE_STATUSES = new Set([
        "SIZE_NOT_OFFERED",
        "OUT_OF_STOCK",
        "COLOR_MISMATCH",
        "SIZE_UNAVAILABLE",
        "COLOR_UNAVAILABLE",
        "BACKEND_UNAVAILABLE",
        "CATALOGUE_UNCONFIRMED",
        "STOCK_UNCONFIRMED",
        "PRODUCT_NOT_FOUND",
      ]);

      const displayProducts = (verified && isVerifiedInventory ? products : [])
        .filter(() => isVerifiedComparison || !UNAVAILABLE_STATUSES.has(toolAction))
        .map((product) => {
          const quantity = requestedSize ? product.stock?.[requestedSize] : undefined;

          if (
            (lastCall?.status === "IN_STOCK" || lastCall?.status === "FOUND") &&
            Number.isInteger(quantity) &&
            quantity > 0
          ) {
            return { ...product, status: `${requestedSize} · ${quantity} in stock` };
          }

          return product;
        });

      fastApiData = {
        response: inventoryClaimRejected && !evidenceRecords.some((record) => record.type === "knowledge")
          ? UNCONFIRMED_CHAT_REPLY
          : result.reply,
        products: displayProducts,
        route,
        routes,
        intent: route === "ACCOUNT_ORDER" ? "account_service"
          : isVerifiedComparison ? "comparison" : lastCall?.name === "check_variant_stock" ? "availability" : null,
        action: route === "ACCOUNT_ORDER" ? (requiresAuth ? "AUTH_REQUIRED" : "ACCOUNT_VIEW_DIRECTED")
          : inventoryClaimRejected ? "UNCONFIRMED" : toolAction,
        requiresAuth,
        guidancePath,
        accountContextMismatch: isAccountGuidance && result.requiresAuth !== requiresAuth,
        decision_source: "evermore_assistant",
        verified,
        evidenceRecords: verified ? evidenceRecords
          : evidenceRecords.filter((record) => record.type === "route" || record.type === "knowledge"),
      };
    } catch {
      console.error("[ChatProxy] Assistant request failed");
      return replyWithEvidence(res, "Assistant fallback response", {
        reply: "Our shopping assistant is momentarily unavailable. You can browse our collection directly or reach our support team at support@theevermore.com.",
        route: "UNCLEAR",
        intent: "service_offline",
        action: "BACKEND_UNAVAILABLE",
        verified: false,
        products: [],
        sessionId,
      });
    }

    const {
      route = "UNCLEAR",
      routes = [],
      intent = null,
      action = "UNKNOWN",
      requiresAuth = false,
      guidancePath = null,
      accountContextMismatch = false,
      response: mlResponse = null,
      decision_source = "unknown",
      needs_review = false,
      products: matchedProducts = [],
      verified = false,
      evidenceRecords = [],
    } = fastApiData || {};

    // Requirement 3: External third-party transactions (e.g. Amazon, Nike, Zara orders) are out of scope
    if (action === "REDIRECT") {
      return replyWithEvidence(res, "External transaction redirect", {
        reply: mlResponse || "I can assist with Evermore purchases, but I can't access another retailer's orders.",
        route,
        intent,
        action,
        needsReview: needs_review,
        verified: false,
        products: [],
        sessionId,
      });
    }

    if (accountContextMismatch || (standalonePersonalOrder && !["ACCOUNT_ORDER", "SECURITY", "OUT_OF_SCOPE"].includes(route))) {
      const signedIn = Boolean(req.user);
      return replyWithEvidence(res, "Account guidance", {
        reply: signedIn
          ? "You can find your orders under Order History on the Account page (/account). Chat cannot look up order details or make changes to your orders."
          : "Please sign in at /sign-in to manage your orders.",
        route: "ACCOUNT_ORDER",
        intent: "account_service",
        action: signedIn ? "ACCOUNT_VIEW_DIRECTED" : "AUTH_REQUIRED",
        requiresAuth: !signedIn,
        guidancePath: signedIn ? "/account" : "/sign-in",
        verified: false,
        products: [],
        sessionId,
      });
    }

    return replyWithEvidence(res, "Assistant response retrieved", {
      reply: contextLost
        ? `Earlier conversation context is unavailable, so this conversation will start fresh. ${mlResponse}`
        : mlResponse,
      route,
      ...(routes.length ? { routes } : {}),
      intent,
      action,
      ...(requiresAuth || route === "ACCOUNT_ORDER" || routes.includes("ACCOUNT_ORDER") ? { requiresAuth } : {}),
      ...(guidancePath ? { guidancePath } : {}),
      decisionSource: decision_source || route,
      needsReview: needs_review,
      verified,
      evidenceRecords,
      ...(contextLost ? { contextLost: true } : {}),
      products: matchedProducts,
      sessionId,
    });
  } catch {
    console.error("[ChatProxy] Unable to complete chat request");
    return ApiResponse.error(res, "Internal error processing chat message", 500);
  }
});

export default router;
