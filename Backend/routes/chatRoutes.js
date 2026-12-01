import { Router } from "express";
import { optionalAuth } from "../middleware/auth.js";
import { createRateLimiter } from "../middleware/rateLimiter.js";
import { ApiResponse } from "../utils/ApiResponse.js";

const router = Router();

// Chat-specific rate limiter (30 queries per minute per client)
const chatLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 30,
  message: "Too many messages sent. Please wait a moment before trying again.",
});

// Intents involving sensitive customer accounts, orders, or money operations
const SENSITIVE_INTENTS = new Set([
  "track_order",
  "cancel_order",
  "refund_inquiry",
  "edit_account",
  "payment_issue",
]);

// Isolated in-memory session context store (Requirement 7)
// Never stores sensitive personal data or credentials; strictly conversational entities
const sessions = new Map();
const SESSION_TTL = 30 * 60 * 1000; // 30 minutes

function getSessionContext(sessionId) {
  if (!sessionId) return {};
  const record = sessions.get(sessionId);
  if (!record) return {};
  if (Date.now() - record.updatedAt > SESSION_TTL) {
    sessions.delete(sessionId);
    return {};
  }
  return record.context || {};
}

function updateSessionContext(sessionId, newContext) {
  if (!sessionId) return;
  sessions.set(sessionId, {
    context: newContext || {},
    updatedAt: Date.now(),
  });
}

// Clean up stale sessions periodically
setInterval(() => {
  const now = Date.now();
  for (const [id, record] of sessions.entries()) {
    if (now - record.updatedAt > SESSION_TTL) {
      sessions.delete(id);
    }
  }
}, 10 * 60 * 1000).unref();

/**
 * POST /api/chat
 * Secure AI Assistant proxy endpoint.
 * Accepts user messages, manages session context, enforces authorization guards,
 * forwards queries to FastAPI, and returns verified responses with product data.
 */
router.post("/", chatLimiter, optionalAuth, async (req, res) => {
  try {
    const { message, sessionId = "default-session" } = req.body || {};

    if (!message || typeof message !== "string" || !message.trim()) {
      return ApiResponse.error(res, "Please provide a valid message.", 400);
    }

    const cleanMessage = message.trim().slice(0, 1000);
    const fastApiUrl = (process.env.FASTAPI_URL || "http://127.0.0.1:8000").replace(/\/$/, "");

    // Retrieve active session context
    const sessionContext = getSessionContext(sessionId);

    let fastApiData = null;
    try {
      const resp = await fetch(`${fastApiUrl}/predict`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "User-Agent": "Evermore-Express-Chat-Proxy",
          "x-internal-key": process.env.EVERMORE_INTERNAL_API_KEY,
        },
        body: JSON.stringify({
          message: cleanMessage,
          context: sessionContext,
        }),
        signal: AbortSignal.timeout(90000), // 90-second timeout guard as the AI service may need time to wake up
      });

      if (!resp.ok) {
        throw new Error(`FastAPI responded with HTTP status ${resp.status}`);
      }

      fastApiData = await resp.json();
    } catch (proxyError) {
      console.error("[ChatProxy] FastAPI connection error:", proxyError.message);
      return ApiResponse.success(res, "Assistant fallback response", {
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
      intent = null,
      action = "UNKNOWN",
      response: mlResponse = null,
      decision_source = "unknown",
      needs_review = false,
      context: updatedContext = null,
      products: matchedProducts = [],
    } = fastApiData || {};

    // Persist non-sensitive conversational context for multi-turn flow
    if (updatedContext) {
      updateSessionContext(sessionId, updatedContext);
    }

    // Requirement 3: External third-party transactions (e.g. Amazon, Nike, Zara orders) are out of scope
    if (action === "REDIRECT") {
      return ApiResponse.success(res, "External transaction redirect", {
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

    // Requirement 9 & 10: Keep sensitive order, refund, and account operations disabled until authenticated.
    // Never trust client-provided history for auth!
    const isPolicyInquiry = /\b(return policy|returns policy|policy|return window|shipping policy|how many days to return|what is your return)\b/i.test(cleanMessage);

    const isSensitiveInquiry =
      !isPolicyInquiry &&
      (SENSITIVE_INTENTS.has(intent) ||
        (/\b(order|track|tracking|cancel|refund|return|account)\b/i.test(cleanMessage) &&
          !/\b(garment|fabric|material|stock|size|color|tee|jacket|trouser|dress|shirt|skirt)\b/i.test(cleanMessage)));

    if (isSensitiveInquiry) {
      if (!req.user) {
        return ApiResponse.success(res, "Authentication required for sensitive operation", {
          reply: "To protect your privacy, order tracking, cancellations, refunds, and account changes require signing in. Please sign in to your Evermore account first, or reach out to support@theevermore.com.",
          route: route || "SUPPORTED",
          intent: intent || "account_security",
          action: "AUTH_REQUIRED",
          requiresAuth: true,
          verified: false,
          products: [],
          sessionId,
        });
      }

      // Customer is authenticated
      const userName = req.user.name || "Customer";
      return ApiResponse.success(res, "Authenticated account inquiry", {
        reply: `Hello ${userName}, your account is verified. You can review and manage your orders anytime in your Account dashboard under 'My Orders'. For immediate order adjustments, our support desk is also on standby at support@theevermore.com.`,
        route,
        intent,
        action: "ACCOUNT_VIEW_DIRECTED",
        requiresAuth: false,
        verified: true,
        products: [],
        sessionId,
      });
    }

    // Determine final message to present
    let finalReply = mlResponse;

    if (!finalReply) {
      if (route === "OOS") {
        finalReply = "I specialize in Evermore clothing, sizing, and inventory. I cannot assist with other stores or unrelated topics. Is your question about our collection?";
      } else if (route === "GREETING") {
        finalReply = "Hello! Welcome to Evermore. How can I help you find the right piece today?";
      } else if (route === "UNCLEAR") {
        finalReply = "Could you tell me a little more about what garment, size, or style you are looking for?";
      } else if (intent === "product_information") {
        finalReply = "Evermore garments are crafted with premium materials such as heavyweight combed cotton, cotton-linen twill, and washed satin. For specific fabric details, please check the product details page or contact support@theevermore.com.";
      } else {
        finalReply = "Our customer care team is delighted to help. Please reach out to us at support@theevermore.com.";
      }
    }

    // Requirement: Verified badge ONLY for information actually confirmed by backend database
    const isVerifiedStockAction = [
      "IN_STOCK",
      "SIZE_UNAVAILABLE",
      "COLOR_UNAVAILABLE",
      "PRODUCT_NOT_FOUND",
      "MULTIPLE_MATCHES",
      "OUT_OF_STOCK",
    ].includes(action) && action !== "BACKEND_UNAVAILABLE";

    return ApiResponse.success(res, "Assistant response retrieved", {
      reply: finalReply,
      route,
      intent,
      action,
      decisionSource: decision_source || route,
      needsReview: needs_review,
      verified: isVerifiedStockAction,
      products: matchedProducts,
      sessionId,
    });
  } catch (err) {
    console.error("[ChatProxy] Unexpected handler error:", err);
    return ApiResponse.error(res, "Internal error processing chat message", 500);
  }
});

export default router;
