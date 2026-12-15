import { moneyDifference, priceConstraints, priceExtremes, validateCandidate } from "./shoppingConstraints.js";
import { auditShoppingExclusions } from "./auditShoppingExclusions.js";

const LEGACY = Object.freeze({
  version: 1, catalogueFactsVerified: false, hardConstraints: "UNKNOWN", operationComplete: false,
  evidenceAvailable: false, eligible: false, reason: "MISSING_VERIFICATION",
});

export function verifyChatShoppingSections(result, message, unconfirmedReply) {
  const sections = result.shoppingSections;
  const rejected = { verification: LEGACY, products: [], reply: unconfirmedReply };
  if (result.route !== "PRODUCT" || !Array.isArray(sections) || sections.length !== 2) return rejected;
  let remaining = message.trim();
  const checked = [];
  for (const [index, section] of sections.entries()) {
    if (typeof section?.message !== "string" || !section.message.trim() || !remaining.startsWith(section.message) ||
        typeof section.reply !== "string" || !section.reply.trim()) return rejected;
    remaining = remaining.slice(section.message.length);
    if (index === 0 && !/^(?:\s*[.!?;,]+|\s+(?:and(?:\s+also)?|also)\b)/i.test(remaining)) return rejected;
    remaining = remaining.replace(/^[.!?;,\s]+/, "");
    if (index === 0) remaining = remaining.replace(/^(?:and(?:\s+also)?|also)\s+/i, "");
    const ids = new Set((Array.isArray(section.evidenceRecords) ? section.evidenceRecords : [])
      .filter((record) => ["inventory", "catalogue"].includes(record?.type)).map(({ referenceId }) => referenceId));
    checked.push(verifyChatShopping(section, section.message, ids));
  }
  if (remaining) return rejected;
  const eligible = checked.every((verification) => verification.eligible);
  return {
    verification: eligible ? checked[0] : LEGACY,
    reply: sections.map(({ reply }, index) => checked[index].eligible ? reply : unconfirmedReply).join("\n\n"),
    products: eligible ? [...new Map(sections.flatMap(({ products }) => products).map((product) => [product.id, product])).values()] : [],
  };
}

function matchesCard(card, fact) {
  if (!fact || !["id", "name", "price", "color", "url"].every((key) => card[key] === fact[key])) return false;
  if (!Array.isArray(card.sizes) || !Array.isArray(fact.sizes) || card.sizes.length !== fact.sizes.length ||
      !card.sizes.every((size, index) => size === fact.sizes[index])) return false;
  const reported = Object.entries(card.stock ?? {});
  const trusted = Object.entries(fact.stock ?? {});
  if (card.status && !trusted.some(([size, count]) => count > 0 && card.status === `${size} · ${count} in stock`)) return false;
  return reported.length === trusted.length && reported.every(([size, quantity]) =>
    Object.hasOwn(fact.stock ?? {}, size) && quantity === fact.stock[size] && Number.isInteger(quantity) && quantity >= 0);
}

export function verifyChatShopping(result, message, evidenceIds) {
  const supplied = result.verification;
  const explicit = priceConstraints(message);
  const extremes = priceExtremes(message);
  if (supplied?.version !== 1) return LEGACY;
  const denied = (reason) => ({
    ...LEGACY, catalogueFactsVerified: supplied.catalogueFactsVerified === true,
    hardConstraints: supplied.hardConstraints === "FAIL" ? "FAIL" : "UNKNOWN", reason,
  });
  if (!supplied.eligible || !supplied.catalogueFactsVerified || supplied.hardConstraints !== "PASS" ||
      !supplied.operationComplete || !supplied.evidenceAvailable || explicit.contradictory || explicit.ambiguousPrice) {
    return denied("UNVERIFIED_RESULT");
  }
  const hard = supplied.scope?.hard;
  if (!hard || typeof hard !== "object" || Array.isArray(hard) || supplied.scope?.currency !== "USD" ||
      !Array.isArray(supplied.facts) || !Array.isArray(result.products)) return denied("INVALID_VERIFICATION");
  if (['excludeTerms', 'excludeColors'].some((key) => hard[key] !== undefined &&
      (!Array.isArray(hard[key]) || hard[key].some((term) => typeof term !== 'string' || !term.trim())))) {
    return denied('INVALID_VERIFICATION');
  }
  const { terms: exclusions, covered } = auditShoppingExclusions(message, hard);
  if (!covered) return denied('UNCONFIRMED_EXCLUSION_SCOPE');
  const explicitScope = explicit.minPrice != null || explicit.maxPrice != null || exclusions.length > 0 || extremes;
  const facts = new Map(supplied.facts.filter((fact) => fact && typeof fact.id === "string").map((fact) => [fact.id, fact]));
  if (facts.size !== supplied.facts.length) return denied("INVALID_VERIFICATION");
  const rawPrice = {};
  for (const key of ["minPrice", "maxPrice"]) {
    if (explicit[key] != null) {
      rawPrice[key] = explicit[key];
      rawPrice[key + "Exclusive"] = explicit[key + "Exclusive"];
    }
  }
  const rawScope = { ...rawPrice, excludeTerms: exclusions };
  for (const card of result.products) {
    const fact = facts.get(card.id);
    if (!evidenceIds.has(card.id) || !matchesCard(card, fact) ||
        validateCandidate(fact, hard) !== "PASS" || validateCandidate(fact, rawScope) !== "PASS") {
      return { ...denied("CONSTRAINT_OR_FACT_MISMATCH"), hardConstraints: "FAIL" };
    }
  }
  const derived = [];
  if (extremes || supplied.operation === "extremes") {
    const compare = supplied.priceComparison;
    const low = compare?.lowIds?.map((id) => facts.get(id)?.price);
    const high = compare?.highIds?.map((id) => facts.get(id)?.price);
    const ids = new Set([...compare?.lowIds || [], ...compare?.highIds || []]);
    const presented = /\bprice difference\b[^$]{0,25}\$([\d,]+(?:\.\d{1,2})?)/i.exec(result.reply);
    if (supplied.operation !== "extremes" || !low?.length || !high?.length ||
        ![...low, ...high].every(Number.isFinite) || low.some((price) => price !== low[0]) ||
        high.some((price) => price !== high[0]) || low[0] > high[0] ||
        compare.difference !== moneyDifference(low[0], high[0]) ||
        !presented || Number(presented[1].replaceAll(",", "")) !== compare.difference ||
        !Number.isInteger(compare.candidateCount) || compare.candidateCount < ids.size ||
        result.products.length !== ids.size || !result.products.every(({ id }) => ids.has(id))) return denied("INCOMPLETE_OPERATION");
    derived.push(compare.difference);
  }
  if (supplied.operation === "comparison" && (result.products.length < 2 ||
      result.products.some(({ name }) => !String(result.reply).includes(name)))) return denied("INCOMPLETE_OPERATION");
  if (supplied.operation === "subtotal") {
    const { productId, quantity } = supplied.quote ?? {};
    const unit = facts.get(productId)?.price;
    const total = Math.round(unit * 100) * quantity;
    if (!result.products.some(({ id }) => id === productId) || !Number.isSafeInteger(quantity) ||
        quantity < 1 || quantity > 99 || !Number.isSafeInteger(total)) return denied("INCOMPLETE_OPERATION");
    derived.push(total / 100);
  }
  if (!result.products.length) {
    const lookup = result.toolCalls?.at(-1);
    const status = lookup?.status;
    if (supplied.absence?.status !== status ||
      (!["NO_MATCHES", "PRODUCT_NOT_FOUND"].includes(status) && !facts.size) ||
      (["NO_MATCHES", "PRODUCT_NOT_FOUND"].includes(status) && supplied.absence.complete !== true) ||
      (explicitScope && status === "NO_MATCHES" &&
        (Object.entries(rawPrice).some(([key, value]) => hard[key] !== value) ||
        !auditShoppingExclusions(message, lookup.args ?? {}).covered))) return denied("UNCONFIRMED_ABSENCE");
    if (["COLOR_MISMATCH", "SIZE_NOT_OFFERED", "OUT_OF_STOCK"].includes(status)) {
      const fact = facts.get(lookup.args?.productId) ?? (facts.size === 1 ? [...facts.values()][0] : null);
      const size = supplied.absence.requestedSize || lookup.args?.size;
      if (!fact || !evidenceIds.has(fact.id)) return denied("UNCONFIRMED_ABSENCE");
      if (status === "COLOR_MISMATCH" &&
          (!lookup.args?.color || validateCandidate(fact, { colors: [lookup.args.color] }) !== "FAIL")) return denied("UNCONFIRMED_ABSENCE");
      if (status === "SIZE_NOT_OFFERED" &&
          (!size || !Array.isArray(fact.sizes) || fact.sizes.includes(size))) return denied("UNCONFIRMED_ABSENCE");
      if (status === "OUT_OF_STOCK" && (size ? fact.stock?.[size] !== 0 :
        !fact.sizes?.length || !fact.sizes.every((offeredSize) => fact.stock?.[offeredSize] === 0))) return denied("UNCONFIRMED_ABSENCE");
    }
  }
  if (!result.routes?.some((route) => route === "POLICY" || route === "CONTACT")) {
    const prices = new Set([...facts.values()].map(({ price }) => price).concat(derived));
    const mentions = [...String(result.reply).matchAll(/\$([\d,]+(?:\.\d{1,2})?)/g)];
    if (mentions.some((match) => !prices.has(Number(match[1].replaceAll(",", ""))))) return denied("UNVERIFIED_PRICE");
  }
  const lastCall = result.toolCalls?.at(-1);
  const stockFact = lastCall?.name === "check_variant_stock" && lastCall.args?.size && facts.get(lastCall.args.productId);
  const stockClaims = [...String(result.reply).matchAll(/\b(\d+)\s+(?:left\b|(?:units?\s+)?in stock\b)/gi)];
  const quantities = stockFact?.stock
    ? [stockFact.stock[lastCall.args.size]] : [...facts.values()].flatMap((fact) => Object.values(fact.stock || {}));
  if (stockClaims.some((match) => !quantities.includes(Number(match[1])))) return denied("UNVERIFIED_STOCK");
  return {
    version: 1, catalogueFactsVerified: true, hardConstraints: "PASS", operationComplete: true,
    evidenceAvailable: true, eligible: true, reason: null,
  };
}
