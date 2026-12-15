import { requestedSubtotalQuantity, wordForm } from './shoppingConstraints.js';

const STATES = new Map([
  ['FOUND', 'MATCHES'], ['IN_STOCK', 'MATCHES'], ['NO_MATCHES', 'EMPTY'], ['PRODUCT_NOT_FOUND', 'EMPTY'],
  ['SIZE_NOT_OFFERED', 'VARIANT_UNAVAILABLE'], ['OUT_OF_STOCK', 'VARIANT_UNAVAILABLE'],
  ['CALCULATED', 'MATCHES'],
]);
const UUID = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
export const V2_CATALOGUE_FALLBACKS = Object.freeze({
  UNCONFIRMED: 'I couldn’t confirm those catalogue details.',
  PARTIAL: 'I couldn’t check the full catalogue. Please try again.',
  INVENTORY_UNAVAILABLE: 'I couldn’t confirm current inventory. Please try again in a moment.',
  NO_RELEVANT_MATCHES: 'I couldn’t confirm a related listing. Try a garment type, colour, or another detail.',
});

const label = (fact) => fact.color ? `${fact.name} (${fact.color})` : fact.name;
const price = (fact) => fact.priceMinor == null ? '' : `$${(fact.priceMinor / 100).toFixed(2).replace(/\.00$/, '')}`;

export function readV2Sections(result, message, requestId) {
  const { shoppingMessage, policy } = result.v2Sections ?? {};
  if (!UUID.test(requestId) || result.v2Sections?.requestId !== requestId ||
      typeof shoppingMessage !== 'string' || !shoppingMessage || typeof policy?.message !== 'string' || !policy.message ||
      typeof policy.reply !== 'string' || !policy.reply.trim() || !Array.isArray(policy.evidenceRecords)) return null;
  const matches = (first, second) => {
    if (!message.startsWith(first)) return false;
    const rest = message.slice(first.length);
    const separator = /^(?:\s*[.!?;,]+\s*(?:and\s+)?|\s+and(?:\s+also)?\s+|\s+also\s+)/i.exec(rest)?.[0];
    return separator && rest.slice(separator.length).trim().replace(/[.!?;,]+$/, '').trimEnd() === second;
  };
  if (!matches(shoppingMessage, policy.message) && !matches(policy.message, shoppingMessage)) return null;
  const now = Date.now();
  const evidence = policy.evidenceRecords.filter((record) => record?.type === 'knowledge' &&
    /^knowledge\/[a-z-]+\.json$/.test(record.source) && /^[a-z0-9-]{1,96}$/.test(record.referenceId) &&
    Date.parse(record.timestamp) <= now + 5_000 && Date.parse(record.timestamp) >= now - 90_000);
  const verified = policy.verified === true && evidence.length > 0;
  return { shoppingMessage, reply: verified ? policy.reply : 'I couldn’t confirm that store policy. Please contact Evermore Support.',
    verified, evidence: verified ? evidence : [] };
}

function render(binding, facts) {
  const fact = facts.find(({ id }) => id === binding.productId);
  switch (binding.status) {
    case 'FOUND': return `${binding.relatedTerms ? 'Here are related catalogue listings' : facts.length === 1 ? 'Here is the matching item' : 'Here are the matching items'}: ${facts.map((item) =>
      [label(item), price(item)].filter(Boolean).join(' — ')).join('; ')}.`;
    case 'IN_STOCK': return `Yes, the ${label(fact)} is in stock in size ${binding.size} — ${binding.quantity} left${price(fact) ? ` (${price(fact)})` : ''}.`;
    case 'CALCULATED': return `${binding.quantity} × ${fact.name} would cost $${(binding.subtotalMinor / 100).toFixed(2)} before shipping.`;
    case 'OUT_OF_STOCK': return `The ${fact.name} in size ${binding.size} is sold out.`;
    case 'SIZE_NOT_OFFERED': return `The ${fact.name} is not offered in ${binding.size}.${fact.sizes.length ? ` It comes in sizes ${fact.sizes.join(', ')}.` : ''}`;
    case 'NO_MATCHES': return 'No matching items were found in the catalogue.';
    case 'PRODUCT_NOT_FOUND': return 'I couldn’t find that product in the catalogue.';
  }
}

function requestedSize(message) {
  const text = wordForm(message);
  const sizes = /(?:^|\b(?:in|size)\s+)((?:extra ){1,9}(?:small|large)|(?:double|triple|quadruple|quintuple) xl|[1-9]?xl|x{2,9}l|xs|small|medium|large|[sml]|[1-9]\d)\b/i;
  const match = sizes.exec(text);
  if (!match || (match.index === 0 && text !== match[1])) return null;
  const term = match[1];
  if (/^(?:extra ){2,9}large$/.test(term)) return `${term.split(' ').length - 1}XL`;
  return ({ 'extra small': 'XS', small: 'S', medium: 'M', large: 'L', 'extra large': 'XL',
    'double xl': '2XL', 'triple xl': '3XL', 'quadruple xl': '4XL', 'quintuple xl': '5XL', '1xl': 'XL' })[term] ??
    (/^x{2,9}l$/.test(term) ? `${term.length - 1}XL` : term.toUpperCase());
}

function validFact(fact) {
  return typeof fact?.id === 'string' && /^[a-z\d][a-z\d_-]{0,79}$/i.test(fact.id) && fact.url === `/product/${fact.id}` &&
    typeof fact.name === 'string' && fact.name.trim() && fact.name.length <= 120 && !/[\p{Cc}<>$]|https?:|\b\d+\s*(?:left|in stock)\b/iu.test(fact.name) &&
    (fact.color == null || (typeof fact.color === 'string' && /^[\p{L}\p{N} -]{1,64}$/u.test(fact.color))) &&
    (fact.priceMinor === null ? fact.price == null : Number.isSafeInteger(fact.priceMinor) && fact.priceMinor >= 0 &&
      fact.priceMinor <= 100_000_000 && fact.price === fact.priceMinor / 100) &&
    Array.isArray(fact.sizes) && new Set(fact.sizes).size === fact.sizes.length &&
    fact.sizes.every((size) => typeof size === 'string' && /^[A-Z0-9 -]{1,16}$/.test(size)) &&
    Object.entries(fact.stock ?? {}).every(([size, count]) => fact.sizes.includes(size) && Number.isSafeInteger(count) && count >= 0);
}

function safeImage(image) {
  if (image === undefined) return true;
  if (typeof image !== 'string' || image.length > 768 || /[\p{Cc}\s\\]/u.test(image)) return false;
  if (/^\/(?!\/).+/.test(image) || /^[\w-][\w./%+-]*(?:[?#].*)?$/.test(image)) return true;
  if (!/^https?:\/\//i.test(image) || !URL.canParse(image)) return false;
  const url = new URL(image);
  return !url.username && !url.password;
}

export function readV2Catalogue(result, message, requestId, slots, now = Date.now()) {
  const { verification: proof } = result;
  const binding = proof?.binding;
  const call = result.toolCalls?.[0];
  const terms = call?.args?.relatedTerms;
  const semantic = terms !== undefined || binding?.relatedTerms !== undefined;
  const subtotal = binding?.operation === 'calculate_subtotal';
  const suppliedState = binding?.issue === 'incomplete_catalogue' ? 'PARTIAL'
    : ['BACKEND_UNAVAILABLE', 'STOCK_UNCONFIRMED'].includes(binding?.status) ? 'INVENTORY_UNAVAILABLE' : 'UNCONFIRMED';
  const fail = (state = 'UNCONFIRMED', rejection = null) => ({ state, reply: V2_CATALOGUE_FALLBACKS[state], rejection });
  if (result.responseVersion !== 2 || proof?.version !== 2 || !UUID.test(requestId) || binding?.requestId !== requestId ||
      !UUID.test(binding.turnId) || result.toolCalls?.length !== 1 || binding.operation !== call?.name ||
      binding.status !== call.status || binding.productId !== call.args?.productId || binding.size !== call.args?.size ||
      proof.scope?.currency !== 'USD' || proof.operation !== (subtotal ? 'subtotal' : 'lookup') ||
      ((binding.status === 'CALCULATED') !== subtotal && proof.eligible)) return fail();
  if (semantic && (binding.operation !== 'search_products' || call.args.query !== undefined || !Array.isArray(terms) ||
      terms.length < 1 || terms.length > 6 || !terms.every((term) => typeof term === 'string' && term.length >= 3 && term.length <= 64 && wordForm(term) === term) ||
      JSON.stringify(terms) !== JSON.stringify(binding.relatedTerms))) return fail();
  if (semantic && binding.status === 'NO_RELEVANT_MATCHES' && binding.complete === true && Array.isArray(result.products) &&
      result.products.length === 0 && !proof.eligible && !result.verified) return fail('NO_RELEVANT_MATCHES');
  if (!proof.eligible || !result.verified) return fail(suppliedState);

  const facts = proof.facts;
  const records = result.evidenceRecords;
  const state = STATES.get(binding.status);
  if (!state || !Array.isArray(facts) || facts.length > 12 || !facts.every(validFact) ||
      new Set(facts.map(({ id }) => id)).size !== facts.length || !Array.isArray(records) || !Array.isArray(result.products) ||
      result.products.length > 12 || result.products.some((card) => typeof card?.id !== 'string')) return fail();
  if (semantic && (binding.status !== 'FOUND' || !facts.every(({ relatedEvidence }) => Array.isArray(relatedEvidence) &&
      relatedEvidence.length <= 6 && relatedEvidence.some((field) => typeof field === 'string' && field.length <= 768 &&
        !/\b(?:no|not|never|without|neither|except|non)\b/.test(wordForm(field)) &&
        terms.some((term) => ` ${wordForm(field)} `.includes(` ${term} `)))))) return fail();
  const hasEvidence = (referenceId, type) => records.some((record) => {
    const time = Date.parse(record?.timestamp);
    return record?.referenceId === referenceId && record.type === type && record.source === 'evermore_catalogue_tool' &&
      record.turnId === binding.turnId && time <= now + 5_000 && time >= now - 90_000;
  });
  const actualIds = new Set(result.products.map(({ id }) => id));
  if (result.products.length !== actualIds.size || result.products.some((card) => !safeImage(card.image) ||
    facts.find(({ id }) => id === card.id)?.image !== card.image)) return fail();
  const shopperSize = requestedSize(message);
  if (subtotal) {
    const [fact] = facts;
    const quantity = requestedSubtotalQuantity(message);
    if (quantity === null || binding.status !== 'CALCULATED' || binding.size !== undefined ||
        quantity !== binding.quantity || quantity !== call.args?.quantity || quantity !== proof.quote?.quantity ||
        facts.length !== 1 || actualIds.size !== 1 || !actualIds.has(fact.id) || fact.id !== binding.productId ||
        proof.quote?.productId !== fact.id || !hasEvidence(fact.id, 'catalogue') ||
        !Number.isSafeInteger(fact.priceMinor) || binding.subtotalMinor !== fact.priceMinor * quantity) return fail();
    if (slots?.selectedProductId !== fact.id) return fail('UNCONFIRMED', 'UNBOUND_SUBTOTAL_PRODUCT');
  } else if (binding.operation === 'check_variant_stock') {
    const [fact] = facts;
    const named = fact && ` ${wordForm(message)} `.includes(` ${wordForm(fact.name)} `);
    const words = wordForm(message);
    const options = /\b(first|second|third|fourth|fifth|[1-5](?:st|nd|rd|th))\b/.exec(words)?.[1] ??
      /\b(?:option|item|number) (one|two|three|four|five|[1-5])\b/.exec(words)?.[1];
    const position = /^\d/.test(options) ? Number(options[0]) - 1 :
      ['first', 'second', 'third', 'fourth', 'fifth', 'one', 'two', 'three', 'four', 'five'].indexOf(options) % 5;
    const expectedId = position >= 0 ? slots?.shownProductIds?.[position] : slots?.selectedProductId;
    if (facts.length !== 1 || !hasEvidence(fact.id, 'inventory') || fact.id !== binding.productId ||
        !binding.size || (shopperSize && shopperSize !== binding.size) ||
        (binding.status === 'IN_STOCK' && (actualIds.size !== 1 || !actualIds.has(fact.id) ||
          binding.quantity !== fact.stock?.[binding.size] || !Number.isSafeInteger(binding.quantity) || binding.quantity <= 0)) ||
        (binding.status === 'OUT_OF_STOCK' && (binding.quantity !== 0 || fact.stock?.[binding.size] !== 0)) ||
        (binding.status === 'SIZE_NOT_OFFERED' && (fact.sizes.includes(binding.size) || binding.quantity !== undefined)) ||
        !['IN_STOCK', 'OUT_OF_STOCK', 'SIZE_NOT_OFFERED'].includes(binding.status)) return fail();
    if ((slots && !named && fact.id !== expectedId) ||
        (!slots && !named && !/\b(?:it|that|this|same|one)\b/.test(words) && position < 0 && words !== wordForm(binding.size))) {
      return fail('UNCONFIRMED', 'UNBOUND_STOCK_PRODUCT');
    }
  } else if (['search_products', 'get_product_details'].includes(binding.operation)) {
    if (shopperSize && (binding.operation !== 'search_products' || call.args?.size !== shopperSize ||
        facts.some((fact) => !Number.isSafeInteger(fact.stock?.[shopperSize]) || fact.stock[shopperSize] < 1))) return fail();
    if (binding.status === 'FOUND') {
      if (!facts.length || actualIds.size !== facts.length || facts.some(({ id }) => !hasEvidence(id, 'catalogue') || !actualIds.has(id)) ||
          (binding.operation === 'get_product_details' && (facts.length !== 1 || facts[0].id !== binding.productId)) ||
          (call.args?.query && (!` ${wordForm(message)} `.includes(` ${wordForm(call.args.query)} `) ||
            facts.some(({ name }) => wordForm(name) !== wordForm(call.args.query))))) return fail();
    } else if (binding.status !== 'NO_MATCHES' || binding.operation !== 'search_products' || !binding.complete || facts.length || actualIds.size ||
        !hasEvidence('search_products', 'catalogue') ||
        ['category', 'color', 'size', 'query'].some((key) => call.args?.[key] != null &&
          wordForm(binding.applied?.[key]) !== wordForm(call.args[key])) ||
        ['minPrice', 'maxPrice', 'minPriceExclusive', 'maxPriceExclusive', 'inStockOnly']
          .some((key) => call.args?.[key] != null && binding.applied?.[key] !== call.args[key])) return fail();
  } else return fail();

  return { state, reply: render(binding, facts), valid: true };
}
