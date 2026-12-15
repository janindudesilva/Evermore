// Portable contract. Keep the store backend copy in sync.
const AMOUNT = String.raw`(?:USD\s*|US\$\s*|\$\s*)?(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(?![\d.,]\d|\d)\b`;
const OPERATORS = {
  lt: 'under|below|less than|lower than|fewer than',
  lte: 'less than or equal to|up to|at most|no higher than|within|maximum(?: of| expenditure of)?|max|budget(?: of| is)?',
  gt: 'over|above|more than|greater than|higher than',
  gte: 'greater than or equal to|at least|minimum(?: of| expenditure of)?|min',
  eq: 'exactly|priced at|equal to',
  approx: 'around|about|approximately|roughly',
};
const REVERSE = { lt: 'gte', lte: 'gt', gt: 'lte', gte: 'lt' };
const PHRASES = Object.fromEntries(Object.entries(OPERATORS).flatMap(([kind, source]) =>
  source.split('|').map((phrase) => [phrase, kind])));
const PRICE_OPERATOR = new RegExp(String.raw`\b(?:(not|no|nothing)\s+)?(${Object.values(OPERATORS).join('|')})\s+${AMOUNT}`, 'gi');
const RANGE = new RegExp(String.raw`\b(?:between|from)\s+${AMOUNT}\s*(?:and|to|[-–—])\s*${AMOUNT}`, 'gi');
const SYMBOLIC_PRICE = new RegExp(String.raw`(?:\b(?:price|budget)\s*|(?=[<>=≤≥]+\s*(?:USD\b|\$)))(<=|>=|<|>|=|≤|≥)\s*${AMOUNT}`, 'gi');
const money = (value) => Number(value.replaceAll(',', ''));

export function priceConstraints(message) {
  const bounds = {};
  const phrases = [];
  let approximatePrice;
  const nonDollar = /(?:€|£|₹)\s*\d|\b(?:EUR|GBP|INR|LKR|CAD|AUD|NZD|JPY|CNY|CHF|AED|SGD|rupees?|euros?|pounds sterling|(?:SL)?Rs\.?)\s*\d|\d\s*(?:EUR|GBP|INR|LKR|CAD|AUD|NZD|JPY|CNY|CHF|AED|SGD|rupees?|euros?|pounds sterling|(?:SL)?Rs)\b/i.test(message);
  let ambiguousPrice = nonDollar;
  function bound(key, value, exclusive) {
    if (!Number.isFinite(value)) { ambiguousPrice = true; return; }
    if (bounds[key] === undefined || (key === 'minPrice' ? value > bounds[key] : value < bounds[key])) {
      bounds[key] = value;
      bounds[key + 'Exclusive'] = exclusive;
    } else if (bounds[key] === value && exclusive) bounds[key + 'Exclusive'] = true;
  }
  const remaining = String(message).replace(RANGE, (whole, low, high) => {
    phrases.push(whole);
    bound('minPrice', money(low), false);
    bound('maxPrice', money(high), false);
    return ' ';
  });
  for (const [whole, operator, amount] of remaining.matchAll(SYMBOLIC_PRICE)) {
    phrases.push(whole);
    const value = money(amount);
    if (['<', '<=', '≤', '='].includes(operator)) bound('maxPrice', value, operator === '<');
    if (['>', '>=', '≥', '='].includes(operator)) bound('minPrice', value, operator === '>');
  }
  for (const match of remaining.matchAll(PRICE_OPERATOR)) {
    if (!/\$|usd/i.test(match[0]) && /^(?:at least|over|under|below|above|more than|less than)$/i.test(match[2]) &&
        /^\s+(?:items?|pieces?|units?|products?|shirts?|sizes?)\b/i.test(remaining.slice(match.index + match[0].length))) continue;
    const operator = match[2].toLowerCase();
    let kind = PHRASES[operator];
    if (!kind) kind = Object.entries(OPERATORS).find(([, pattern]) => new RegExp('^(?:' + pattern + ')$').test(operator))?.[0];
    if (match[1]) {
      if (!REVERSE[kind]) { ambiguousPrice = true; continue; }
      kind = REVERSE[kind];
    }
    phrases.push(match[0]);
    const value = money(match[3]);
    if (kind === 'approx') approximatePrice = value;
    if (kind === 'lt' || kind === 'lte' || kind === 'eq') bound('maxPrice', value, kind === 'lt');
    if (kind === 'gt' || kind === 'gte' || kind === 'eq') bound('minPrice', value, kind === 'gt');
  }
  if (!phrases.length) {
    const cap = remaining.match(new RegExp(String.raw`\bfor\s+(?=\$)${AMOUNT}(?:\s+or less\b)?|(?=\$)${AMOUNT}\s+or less\b`, 'i'));
    if (cap) {
      phrases.push(cap[0]);
      bound('maxPrice', money(cap[1] ?? cap[2]), false);
    }
  }
  return {
    ...bounds, phrases, approximatePrice, ambiguousPrice, currency: nonDollar ? null : 'USD',
    contradictory: bounds.minPrice > bounds.maxPrice ||
      (bounds.minPrice != null && bounds.minPrice === bounds.maxPrice && (bounds.minPriceExclusive || bounds.maxPriceExclusive)),
  };
}

export const wordForm = (value = '') => String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '')
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const SUBTOTAL_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

export function requestedSubtotalQuantity(message) {
  const text = message.trim().toLowerCase().replace(/[?.!]+$/, '').replace(/\s+/g, ' ');
  const match = /^(?:and )?(?:(?:how much(?: would it cost)?|what is the subtotal) for (\w+)|what would (\w+) cost)(?: (?:of (?:them|those)|units?|items?))?(?: please)?$/.exec(text);
  const term = match?.[1] ?? match?.[2];
  if (!term) return null;
  const quantity = /^[1-9]\d?$/.test(term) ? Number(term) : SUBTOTAL_WORDS.indexOf(term) + 1;
  return quantity || null;
}

function singular(value) {
  return wordForm(value).replace(/\b(\w+(?:ss|ch|sh|x))es\b/g, '$1')
    .replace(/\b(\w{3,}[^s])s\b/g, '$1')
    .replace(/\bt shirts?\b|\btshirts?\b/g, 'tee');
}

export function priceExtremes(message) {
  const text = wordForm(message);
  const low = /\b(?:cheapest|least expensive|lowest(?: priced| price)?)\b/.test(text);
  const high = /\b(?:most expensive|highest(?: priced| price)?|priciest)\b/.test(text);
  return low && high && !/\b(?:from|starting with) (?:the )?(?:cheapest|least expensive|lowest|most expensive|highest|priciest)\b/.test(text);
}

const GARMENT_CATEGORIES = new Map(Object.entries({
  shirt: 'shirt', tee: 'tee', dress: 'dress', gown: 'dress', blouse: 'blouse',
  jacket: 'jacket', coat: 'jacket', trouser: 'trouser', pant: 'trouser',
  skirt: 'skirt', sweater: 'sweater', cardigan: 'cardigan', hoodie: 'hoodie', blazer: 'blazer', short: 'short',
}));

export function matchesExcludedTerm(fact, term) {
  const target = singular(term);
  if (!target) return false;
  const garment = GARMENT_CATEGORIES.get(target);
  const actualGarment = garment && GARMENT_CATEGORIES.get(singular(fact.category));
  if (actualGarment) return actualGarment === garment;
  const fields = [fact.name, fact.category, fact.collection, fact.color, ...(fact.attributes ?? [])].map(singular);
  if (fields.some((field) => (' ' + field + ' ').includes(' ' + target + ' '))) return true;
  const pieces = target.split(' ');
  const words = new Set(fields.join(' ').split(' '));
  return pieces.length > 1 && pieces.every((part) => words.has(part));
}

export function validateCandidate(fact, hard = {}) {
  if (!fact) return 'UNKNOWN';
  const price = fact.price;
  if (hard.minPrice != null || hard.maxPrice != null) {
    if (!Number.isFinite(price)) return 'UNKNOWN';
    if (hard.minPrice != null && (price < hard.minPrice || (hard.minPriceExclusive && price === hard.minPrice))) return 'FAIL';
    if (hard.maxPrice != null && (price > hard.maxPrice || (hard.maxPriceExclusive && price === hard.maxPrice))) return 'FAIL';
  }
  if (hard.includeProductIds?.length && !hard.includeProductIds.includes(fact.id)) return 'FAIL';
  if (hard.categories?.length) {
    const categories = [fact.category, fact.collection].filter(Boolean);
    if (!categories.length) return 'UNKNOWN';
    if (!hard.categories.some((value) => categories.some((category) => singular(category) === singular(value)))) return 'FAIL';
  }
  if (hard.colors?.length || hard.excludeColors?.length) {
    if (!fact.color) return 'UNKNOWN';
    const accepted = (color) => wordForm(fact.color) === wordForm(color) ||
      (['olive', 'green'].includes(color) && fact.color === 'olive green') ||
      (['grey', 'gray', 'charcoal'].includes(color) && ['grey', 'gray', 'charcoal grey'].includes(fact.color)) ||
      (color === 'beige' && fact.color === 'cream') || (['brown', 'khaki'].includes(color) && fact.color === 'tan');
    if ((hard.colors?.length && !hard.colors.some(accepted)) || hard.excludeColors?.some(accepted)) return 'FAIL';
  }
  if (hard.excludeTerms?.length) {
    if (hard.excludeTerms.some((term) => matchesExcludedTerm(fact, term))) return 'FAIL';
    if (!fact.category || !fact.color) return 'UNKNOWN';
  }
  if (hard.sizes?.length) {
    if (!Array.isArray(fact.sizes)) return 'UNKNOWN';
    if (!hard.sizes.every((size) => fact.sizes.includes(size))) return 'FAIL';
  }
  if (hard.available || hard.quantity != null) {
    const sizes = hard.sizes?.length ? hard.sizes : fact.sizes || [];
    const quantities = sizes.map((size) => fact.stock?.[size]);
    const minimum = hard.quantity ?? 1;
    if (hard.sizes?.length ? !quantities.every((qty) => Number.isInteger(qty) && qty >= minimum)
      : !quantities.some((qty) => Number.isInteger(qty) && qty >= minimum)) {
      return !quantities.length || quantities.some((qty) => !Number.isInteger(qty)) ? 'UNKNOWN' : 'FAIL';
    }
  }
  return 'PASS';
}

export function moneyDifference(low, high) {
  return (Math.round(high * 100) - Math.round(low * 100)) / 100;
}
