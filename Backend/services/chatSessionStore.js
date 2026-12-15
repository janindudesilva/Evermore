import mongoose from "mongoose";
import { applyV2Slots, readV2Memory, validV2Patch } from "./chatSlotPatch.js";

export const CHAT_SESSION_TTL_MS = 30 * 60 * 1000;
const HISTORY_LIMIT = 20;
const MAX_SHOWN_PRODUCTS = 50;
const RESERVATION_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const SENSITIVE_TEXT = /\b(?:password|token|otp|verification code)\s*(?:[:=]|\s+is\b)|\b(?:GEMINI_API_KEY|GROQ_API_KEY|EVERMORE_INTERNAL_API_KEY|CHAT_SESSION_SECRET|gsk_[\w-]{20,}|AIza[\w-]{35}|Bearer\s+[A-Za-z0-9._-]+)\b/i;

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
  const context = state.shoppingContext || {};
  const pendingBudget = {};
  for (const field of ["minPrice", "maxPrice"]) {
    const value = context.pendingBudget?.[field];
    if (Number.isFinite(value) && value >= 0 && value <= 1_000_000) {
      pendingBudget[field] = value;
      pendingBudget[field + "Exclusive"] = context.pendingBudget[field + "Exclusive"] === true;
    }
  }
  const shoppingContext = {
    occasion: cleanFilter(context.occasion, 64),
    style: cleanFilter(context.style, 64),
    previousSize: cleanFilter(context.previousSize, 16),
    pendingCategory: cleanFilter(context.pendingCategory, 40),
    recommendation: context.recommendation === true,
    ...(Number.isSafeInteger(context.quantity) && context.quantity >= 1 && context.quantity <= 99 ? { quantity: context.quantity } : {}),
    ...(Object.keys(pendingBudget).length ? { pendingBudget } : {}),
    ...(["PRODUCT", "SIZE", "PREFERENCES"].includes(context.pending) ? { pending: context.pending } : {}),
    ...(Array.isArray(context.excludedColors) ? { excludedColors: context.excludedColors.slice(0, 4).map((value) => cleanFilter(value, 40)).filter(Boolean) } : {}),
    ...(Array.isArray(context.excludeTerms) ? { excludeTerms: context.excludeTerms.slice(0, 8).map((value) => cleanFilter(value, 64)).filter(Boolean) } : {}),
    ...(Array.isArray(context.recentProducts) ? { recentProducts: context.recentProducts.slice(0, 8).flatMap((product) => {
      const name = cleanFilter(product?.name, 100);
      return typeof product?.id === "string" && /^[\w-]{1,100}$/.test(product.id) && name ? [{ id: product.id, name }] : [];
    }) } : {}),
  };
  return {
    activeFilters,
    selectedProductId: boundedText(state.selectedProductId, 100),
    shownProducts,
    shoppingContext,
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
          ...(readV2Memory(row.v2Memory) ? { v2Memory: row.v2Memory } : {}),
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
    async reserveModelCalls(scope, turnLimit, conversationLimit, requestId) {
      if (!RESERVATION_ID.test(requestId) || !Number.isSafeInteger(turnLimit) || turnLimit <= 0 || turnLimit > 4 ||
          !Number.isSafeInteger(conversationLimit) || conversationLimit <= 0 || conversationLimit > 40) return 0;
      if (scope.ownerId && await this.getEpoch(scope.ownerId) !== scope.sessionEpoch) return 0;
      const col = await open();
      const used = { $ifNull: ["$geminiBudgetUsed", { $ifNull: ["$geminiCalls", 0] }] };
      const remaining = { $max: [0, { $subtract: [conversationLimit, used] }] };
      const grant = { $min: [turnLimit, remaining] };
      const reserve = () => col.findOneAndUpdate({ ...liveSession(scope, new Date(now())),
        "pendingModelReservations.id": { $ne: requestId }, settledModelReservations: { $ne: requestId },
        $expr: { $lt: [used, conversationLimit] },
      }, [
        { $set: { geminiBudgetUsed: { $add: [used, grant] }, pendingModelReservations: {
          $concatArrays: [{ $ifNull: ["$pendingModelReservations", []] }, [{ id: requestId, grant }]],
        } } },
      ], { returnDocument: "before", projection: { geminiBudgetUsed: 1, geminiCalls: 1 } });
      let previous = await reserve();
      if (!previous) {
        // Another request may have created the session after the first attempt missed it.
        const active = await col.findOne(liveSession(scope, new Date(now())), { projection: { _id: 1 } });
        if (active || await this.saveSession(scope, {})) previous = await reserve();
      }
      if (!previous) return 0;
      return Math.min(turnLimit, Math.max(0, conversationLimit - (previous.geminiBudgetUsed ?? previous.geminiCalls ?? 0)));
    },
    async applyV2Patch(scope, patch) {
      if (!validV2Patch(patch)) return "INVALID";
      if (scope.ownerId && await this.getEpoch(scope.ownerId) !== scope.sessionEpoch) return "STALE";
      const col = await open();
      const time = new Date(now());
      const filter = liveSession(scope, time);
      let row = await col.findOne(filter, { projection: { v2Memory: 1 } });
      if (!row && patch.baseRevision === 0 && await this.saveSession(scope, {})) {
        row = await col.findOne(filter, { projection: { v2Memory: 1 } });
      }
      if (!row) return "STALE";
      const previous = readV2Memory(row.v2Memory);
      if (previous?.operations.includes(patch.id)) return "DUPLICATE";
      const revision = previous?.revision ?? 0;
      if (revision !== patch.baseRevision || (row.v2Memory !== undefined && !previous)) return "STALE";
      const revisionFilter = previous ? { "v2Memory.version": 1, "v2Memory.revision": revision } : { v2Memory: { $exists: false } };
      const applied = await col.updateOne({ ...liveSession(scope, new Date(now())), ...revisionFilter }, {
        $set: { v2Memory: { version: 1, revision: revision + 1, slots: applyV2Slots(previous?.slots ?? {}, patch),
          operations: [...(previous?.operations ?? []), patch.id].slice(-20) } },
      });
      if (applied.matchedCount) return "APPLIED";
      const latest = await col.findOne(liveSession(scope, new Date(now())), { projection: { "v2Memory.operations": 1 } });
      return latest?.v2Memory?.operations?.includes(patch.id) ? "DUPLICATE" : "STALE";
    },
    async settleModelCalls(scope, reserved, actual, requestId) {
      if (!RESERVATION_ID.test(requestId) || !Number.isSafeInteger(reserved) || reserved < 1 || reserved > 4 ||
          !Number.isSafeInteger(actual) || actual < 0 || actual > reserved) return false;
      if (scope.ownerId && await this.getEpoch(scope.ownerId) !== scope.sessionEpoch) return false;
      const col = await open();
      const result = await col.updateOne({ ...liveSession(scope, new Date(now())),
        pendingModelReservations: { $elemMatch: { id: requestId, grant: reserved } },
      }, {
        $inc: { geminiBudgetUsed: actual - reserved, geminiCalls: actual },
        $pull: { pendingModelReservations: { id: requestId } },
        $push: { settledModelReservations: { $each: [requestId], $slice: -80 } },
      });
      return result.matchedCount === 1;
    },
    async revokeSession(scope, expiresAt) {
      const col = await open();
      await col.updateOne({ ...scope, kind: "session" }, {
        $set: { revokedAt: new Date(now()) },
        $max: { expiresAt: new Date(expiresAt) },
        $unset: { conversationHistory: "", activeFilters: "", selectedProductId: "", shownProducts: "", shoppingContext: "", v2Memory: "", geminiBudgetUsed: "", geminiCalls: "",
          pendingModelReservations: "", settledModelReservations: "" },
      }, { upsert: true });
    },
  };
}

export function createMemoryChatSessionStore({ now = Date.now, ttlMs = CHAT_SESSION_TTL_MS,
  maxSessions = Number(process.env.MAX_CHAT_SESSIONS) || 2000 } = {}) {
  const epochs = new Map();
  const revokedSessions = new Map();
  const sessions = new Map();
  const epochOf = (ownerId) => epochs.get(ownerId) ?? 0;
  const blocked = (scope, time) => (revokedSessions.get(scope.sessionId) || 0) > time ||
    (scope.ownerId !== null && epochOf(scope.ownerId) !== scope.sessionEpoch);

  function getSession(scope, create = false) {
    const time = now();
    if (blocked(scope, time)) return null;
    let row = sessions.get(scope.sessionId);
    if (row && (row.ownerId !== scope.ownerId || row.sessionEpoch !== scope.sessionEpoch)) return null;
    if (row?.expiresAt <= time) {
      sessions.delete(scope.sessionId);
      row = null;
    }
    if (row || !create) return row;
    if (sessions.size >= Math.max(1, maxSessions)) {
      for (const [id, entry] of sessions) if (entry.expiresAt <= time) sessions.delete(id);
      if (sessions.size >= Math.max(1, maxSessions)) return null;
    }
    row = { ownerId: scope.ownerId, sessionEpoch: scope.sessionEpoch, expiresAt: time + ttlMs,
      state: {}, history: [], used: 0, calls: 0, pending: new Map(), settled: [] };
    sessions.set(scope.sessionId, row);
    return row;
  }

  return {
    persistent: false,
    managed: true,
    async getEpoch(ownerId) { return epochOf(ownerId); },
    async rotateEpoch(ownerId) {
      const epoch = epochOf(ownerId) + 1;
      epochs.set(ownerId, epoch);
      return epoch;
    },
    async readSession(scope) {
      const row = getSession(scope);
      if (!row) return { blocked: blocked(scope, now()) || sessions.has(scope.sessionId) };
      row.expiresAt = now() + ttlMs;
      return { state: { ...row.state, history: row.history, geminiCalls: row.calls,
        ...(row.v2Memory ? { v2Memory: row.v2Memory } : {}) } };
    },
    async saveSession(scope, state) {
      const row = getSession(scope, true);
      if (!row) return false;
      const turns = sanitizeHistory(state.turns, 2);
      if (turns.length) {
        row.state = sanitizeState(state);
        row.history = [...row.history, ...turns].slice(-HISTORY_LIMIT);
      }
      row.expiresAt = now() + ttlMs;
      return true;
    },
    async reserveModelCalls(scope, turnLimit, conversationLimit, requestId) {
      if (!RESERVATION_ID.test(requestId) || !Number.isSafeInteger(turnLimit) || turnLimit < 1 || turnLimit > 4 ||
          !Number.isSafeInteger(conversationLimit) || conversationLimit < 1 || conversationLimit > 40) return 0;
      const row = getSession(scope, true);
      if (!row || row.pending.has(requestId) || row.settled.includes(requestId)) return 0;
      const grant = Math.min(turnLimit, Math.max(0, conversationLimit - row.used));
      if (grant) {
        row.used += grant;
        row.pending.set(requestId, grant);
      }
      return grant;
    },
    async settleModelCalls(scope, reserved, actual, requestId) {
      const row = getSession(scope);
      if (!row?.pending.has(requestId) || row.pending.get(requestId) !== reserved ||
          !Number.isSafeInteger(actual) || actual < 0 || actual > reserved) return false;
      row.pending.delete(requestId);
      row.used += actual - reserved;
      row.calls += actual;
      row.settled = [...row.settled, requestId].slice(-80);
      return true;
    },
    async applyV2Patch(scope, patch) {
      if (!validV2Patch(patch)) return "INVALID";
      const row = getSession(scope, patch.baseRevision === 0);
      if (!row) return "STALE";
      const previous = row.v2Memory;
      if (previous?.operations.includes(patch.id)) return "DUPLICATE";
      const revision = previous?.revision ?? 0;
      if (revision !== patch.baseRevision) return "STALE";
      row.v2Memory = { version: 1, revision: revision + 1, slots: applyV2Slots(previous?.slots ?? {}, patch),
        operations: [...(previous?.operations ?? []), patch.id].slice(-20) };
      row.expiresAt = now() + ttlMs;
      return "APPLIED";
    },
    async revokeSession(scope, expiresAt) {
      const row = sessions.get(scope.sessionId);
      if (row && (row.ownerId !== scope.ownerId || row.sessionEpoch !== scope.sessionEpoch)) return;
      const time = now();
      for (const [id, expires] of revokedSessions) if (expires <= time) revokedSessions.delete(id);
      sessions.delete(scope.sessionId);
      revokedSessions.set(scope.sessionId, Math.max(expiresAt, revokedSessions.get(scope.sessionId) ?? 0));
    },
  };
}

const localStore = createMemoryChatSessionStore();

let configuredStore;
export function getChatSessionStore(req) {
  if (req?.app?.locals.chatSessionStore) return req.app.locals.chatSessionStore;
  const uri = process.env.CHAT_SESSION_MONGO_URI;
  if (!uri) return localStore;
  configuredStore ||= createMongoChatSessionStore({ uri, dbName: process.env.CHAT_SESSION_DB_NAME });
  return configuredStore;
}
