const FILTERS = ["category", "color", "size", "minPrice", "maxPrice", "minPriceExclusive", "maxPriceExclusive", "excludeTerms", "inStockOnly"];
const ID = /^[a-z\d][a-z\d_-]{0,79}$/i;
const UUID = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const TOPICS = ["shopping", "policy"];
const shape = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).every((key) => keys.includes(key));
const text = (value) => typeof value === "string" && /^[\p{L}\p{N}][\p{L}\p{N} &'-]{0,63}$/u.test(value) &&
  !/\bAIza[\w-]{35}\b/.test(value);
const id = (value) => typeof value === "string" && ID.test(value);

function validSlots(slots) {
  if (!shape(slots, ["filters", "topic", "selectedProductId", "shownProductIds"])) return false;
  if (Object.hasOwn(slots, "topic") && !TOPICS.includes(slots.topic)) return false;
  if (Object.hasOwn(slots, "selectedProductId") && slots.selectedProductId !== null && !id(slots.selectedProductId)) return false;
  if (Object.hasOwn(slots, "shownProductIds") &&
      (!Array.isArray(slots.shownProductIds) || slots.shownProductIds.length > 12 || !slots.shownProductIds.every(id))) return false;
  if (!Object.hasOwn(slots, "filters")) return true;
  if (!shape(slots.filters, FILTERS)) return false;
  return Object.entries(slots.filters).every(([key, value]) => {
    if (key === "excludeTerms") return Array.isArray(value) && value.length <= 8 && value.every(text);
    if (key === "minPrice" || key === "maxPrice") return Number.isFinite(value) && value >= 0 && value <= 1_000_000;
    if (key.endsWith("Exclusive") || key === "inStockOnly") return typeof value === "boolean";
    return text(value);
  });
}

export function readV2Memory(value) {
  return shape(value, ["version", "revision", "slots", "operations"]) && value.version === 1 && Number.isSafeInteger(value.revision) && value.revision >= 0 &&
    validSlots(value.slots) && Array.isArray(value.operations) && value.operations.length <= 20 &&
    value.operations.every((entry) => typeof entry === "string" && UUID.test(entry)) ? value : null;
}

export function validV2Patch(patch) {
  const required = ["version", "baseRevision", "id", "operation"];
  if (!patch || patch.version !== 1 || !Number.isSafeInteger(patch.baseRevision) || patch.baseRevision < 0 ||
      typeof patch.id !== "string" || !UUID.test(patch.id)) return false;
  switch (patch.operation) {
    case "RESET": return shape(patch, required);
    case "REMOVE": return shape(patch, [...required, "remove"]) && Array.isArray(patch.remove) &&
      patch.remove.length > 0 && patch.remove.length <= FILTERS.length && patch.remove.every((key) => FILTERS.includes(key));
    case "SWITCH_TOPIC": return shape(patch, [...required, "topic"]) && TOPICS.includes(patch.topic);
    case "MERGE":
    case "REPLACE": return shape(patch, [...required, "slots"]) && validSlots(patch.slots);
    default: return false;
  }
}

export function applyV2Slots(slots, patch) {
  switch (patch.operation) {
    case "RESET": return {};
    case "REMOVE": return { ...slots, filters: Object.fromEntries(Object.entries(slots.filters ?? {})
      .filter(([key]) => !patch.remove.includes(key))) };
    case "SWITCH_TOPIC": return { ...slots, topic: patch.topic };
    case "MERGE": return { ...slots, ...patch.slots, filters: { ...slots.filters, ...patch.slots.filters } };
    case "REPLACE": return patch.slots;
  }
}
