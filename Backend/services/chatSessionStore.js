import mongoose from "mongoose";

export const CHAT_SESSION_TTL_MS = 30 * 60 * 1000;
const HISTORY_LIMIT = 20;
const MAX_SHOWN_PRODUCTS = 50;
const SENSITIVE_TEXT = /\b(?:password|token|otp|verification code)\s*(?:[:=]|\s+is\b)|\b(?:GEMINI_API_KEY|EVERMORE_INTERNAL_API_KEY|CHAT_SESSION_SECRET|Bearer\s+[A-Za-z0-9._-]+)\b/i;

function boundedText(value, maxLength) {
  return typeof value === "string" ? value.slice(0, maxLength) : null;
}

function scrubText(text) {
  return SENSITIVE_TEXT.test(text) ? "[redacted sensitive input]" : text
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, "[redacted email]")
    .replace(/\+\d[\d\s-]{6,}\d/g, "[redacted phone]")
    .replace(/\border\s*#\s*[\w-]+/gi, "[redacted order reference]");
}

function sanitizeHistory(entries, limit) {
  return (Array.isArray(entries) ? entries.slice(-limit) : []).flatMap((entry) => {
    if (entry?.role !== "user" && entry?.role !== "model") return [];
    const raw = boundedText(entry.parts?.[0]?.text, 1000);
    if (!raw) return [];
    return [{ role: entry.role, parts: [{ text: scrubText(raw) }] }];
  });
}

function sanitizeState(state = {}) {
  const filters = state.activeFilters || {};
  const cleanFilter = (value, limit) => {
    const text = boundedText(value, limit);
    return text && scrubText(text) === text ? text : null;
  };
  const activeFilters = {
    category: cleanFilter(filters.category, 40),
    color: cleanFilter(filters.color, 40),
    size: cleanFilter(filters.size, 16),
    minPrice: Number.isFinite(filters.minPrice) && filters.minPrice >= 0 ? filters.minPrice : null,
    maxPrice: Number.isFinite(filters.maxPrice) && filters.maxPrice >= 0 ? filters.maxPrice : null,
    inStockOnly: filters.inStockOnly === true,
    ...(filters.minPriceExclusive === true ? { minPriceExclusive: true } : {}),
    ...(filters.maxPriceExclusive === true ? { maxPriceExclusive: true } : {}),
  };
  const shownProducts = (Array.isArray(state.shownProducts) ? state.shownProducts.slice(0, MAX_SHOWN_PRODUCTS) : [])
    .filter((product) => typeof product?.id === "string" && typeof product.name === "string")
    .map((product) => ({ id: product.id.slice(0, 100), name: scrubText(product.name.slice(0, 120)) }));
  return {
    activeFilters,
    selectedProductId: boundedText(state.selectedProductId, 100),
    shownProducts,
  };
}

function ownerEpochId(ownerId) {
  return "epoch:" + ownerId;
}

export function createMongoChatSessionStore({
  uri,
  dbName = "evermore_assistant",
  collection = null,
  now = Date.now,
  ttlMs = CHAT_SESSION_TTL_MS,
  maxSessions = Number(process.env.MAX_CHAT_SESSIONS) || 2000,
}) {
  let client;
  let opening;
  async function open() {
    if (!opening) {
      opening = (async () => {
        let col = collection;
        if (!col) {
          client = new mongoose.mongo.MongoClient(uri, {
            serverSelectionTimeoutMS: 3000,
            connectTimeoutMS: 3000,
            timeoutMS: 3000,
            maxPoolSize: 5,
          });
          await client.connect();
          col = client.db(dbName).collection("chat_sessions");
        }
        await col.createIndex({ sessionId: 1 }, { unique: true });
        await col.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
        await col.createIndex({ kind: 1, lastActivity: 1 });
        return col;
      })().catch(async (error) => {
        await client?.close().catch(() => {});
        client = null;
        opening = null;
        throw error;
      });
    }
    return opening;
  }

  function liveSession(scope, time) {
    return { ...scope, kind: "session", revokedAt: null, expiresAt: { $gt: time } };
  }

  return {
    persistent: true,
    async close() {
      await client?.close();
      client = null;
      opening = null;
    },
    async getEpoch(ownerId) {
      const col = await open();
      const time = now();
      const row = await col.findOneAndUpdate(
        { sessionId: ownerEpochId(ownerId), expiresAt: { $gt: new Date(time) } },
        { $max: { expiresAt: new Date(time + 2 * ttlMs) } },
        { returnDocument: "after" }
      );
      return row?.sessionEpoch ?? 0;
    },
    async rotateEpoch(ownerId) {
      const col = await open();
      const row = await col.findOneAndUpdate(
        { sessionId: ownerEpochId(ownerId) },
        {
          $inc: { sessionEpoch: 1 },
          $setOnInsert: { kind: "epoch", ownerId },
          $max: { expiresAt: new Date(now() + 2 * ttlMs) },
        },
        { returnDocument: "after", upsert: true }
      );
      return row.sessionEpoch;
    },
    async readSession(scope) {
      const col = await open();
      const time = new Date(now());
      const row = await col.findOneAndUpdate(liveSession(scope, time), {
        $max: { lastActivity: time, expiresAt: new Date(time.getTime() + ttlMs) },
      }, { returnDocument: "after" });
      if (row) {
        return { state: {
          ...sanitizeState(row),
          geminiCalls: row.geminiCalls ?? 0,
          history: sanitizeHistory(row.conversationHistory, HISTORY_LIMIT),
        } };
      }
      return { blocked: Boolean(await col.findOne({ sessionId: scope.sessionId }, { projection: { _id: 1 } })) };
    },
    async saveSession(scope, state) {
      const col = await open();
      const time = new Date(now());
      const sanitized = sanitizeState(state);
      const turns = sanitizeHistory(state.turns, 2);
      const filter = liveSession(scope, time);
      const update = {
        $setOnInsert: { createdAt: time },
        $max: { lastActivity: time, expiresAt: new Date(time.getTime() + ttlMs) },
        ...(turns.length ? {
          $set: sanitized,
          $push: { conversationHistory: { $each: turns, $slice: -HISTORY_LIMIT } },
        } : {}),
      };
      let result;
      try {
        result = await col.updateOne(filter, update, { upsert: true });
      } catch (error) {
        if (error.code !== 11000) throw error;
        // A simultaneous first turn inserted this ID, or rotation made it inaccessible.
        result = await col.updateOne(filter, update);
      }
      if (result.upsertedCount) {
        const active = { kind: "session", revokedAt: null, expiresAt: { $gt: time } };
        const excess = (await col.countDocuments(active)) - Math.max(1, maxSessions);
        if (excess > 0) {
          const oldest = await col.find({ ...active, sessionId: { $ne: scope.sessionId } })
            .sort({ lastActivity: 1, _id: 1 }).limit(excess).toArray();
          for (const row of oldest) {
            await col.deleteOne({ _id: row._id, lastActivity: row.lastActivity, revokedAt: null });
          }
        }
      }
      return Boolean(result.matchedCount || result.upsertedCount);
    },
    async reserveModelCalls(scope, turnLimit, conversationLimit) {
      if (turnLimit === 0 || conversationLimit === 0) return 0;
      const col = await open();
      const time = new Date(now());
      const filter = liveSession(scope, time);
      const used = { $ifNull: ["$geminiBudgetUsed", { $ifNull: ["$geminiCalls", 0] }] };
      const remaining = { $max: [0, { $subtract: [conversationLimit, used] }] };
      const grant = { $min: [turnLimit, remaining] };
      const reserve = () => col.findOneAndUpdate(filter, [
        { $set: { geminiBudgetUsed: { $add: [used, grant] } } },
      ], { returnDocument: "before", projection: { geminiBudgetUsed: 1, geminiCalls: 1 } });
      let previous = await reserve();
      if (!previous && await this.saveSession(scope, {})) previous = await reserve();
      if (!previous) return 0;
      return Math.min(turnLimit, Math.max(0, conversationLimit - (previous.geminiBudgetUsed ?? previous.geminiCalls ?? 0)));
    },
    async settleModelCalls(scope, reserved, actual) {
      const col = await open();
      await col.updateOne(liveSession(scope, new Date(now())), {
        $inc: { geminiBudgetUsed: actual - reserved, geminiCalls: actual },
      });
    },
    async revokeSession(scope, expiresAt) {
      const col = await open();
      await col.updateOne({ ...scope, kind: "session" }, {
        $set: { revokedAt: new Date(now()) },
        $max: { expiresAt: new Date(expiresAt) },
        $unset: { conversationHistory: "", activeFilters: "", selectedProductId: "", shownProducts: "", geminiBudgetUsed: "", geminiCalls: "" },
      }, { upsert: true });
    },
  };
}

const epochs = new Map();
const revokedSessions = new Map();
const localStore = {
  persistent: false,
  async getEpoch(ownerId) {
    return epochs.get(ownerId) ?? 0;
  },
  async rotateEpoch(ownerId) {
    const epoch = (epochs.get(ownerId) ?? 0) + 1;
    epochs.set(ownerId, epoch);
    return epoch;
  },
  async readSession(scope) {
    return { blocked: (revokedSessions.get(scope.sessionId) || 0) > Date.now() };
  },
  async revokeSession(scope, expiresAt) {
    for (const [id, expires] of revokedSessions) {
      if (expires <= Date.now()) revokedSessions.delete(id);
    }
    revokedSessions.set(scope.sessionId, expiresAt);
  },
};

let configuredStore;
export function getChatSessionStore(req) {
  if (req?.app?.locals.chatSessionStore) return req.app.locals.chatSessionStore;
  const uri = process.env.CHAT_SESSION_MONGO_URI;
  if (!uri) return localStore;
  configuredStore ||= createMongoChatSessionStore({ uri, dbName: process.env.CHAT_SESSION_DB_NAME });
  return configuredStore;
}
