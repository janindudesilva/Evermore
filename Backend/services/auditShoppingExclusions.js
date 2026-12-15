import { wordForm } from './shoppingConstraints.js';

// Work from the original utterance, including when the assistant supplies an empty scope.
const DIRECT = /\b(?:without|exclud\w*|except(?: for)?|avoid|skip|omit|remove|apart from|(?:other|rather) than|(?:rule|ruling|leave|leaving|filter|filtering|screen) out)\s+(.*)/i;
const NEGATED = /\b(?:(?:do(?:n['’]?t| not)|never|can['’]?t|cannot)\s+(?:want|need|like|wear|buy|include|show|select|consider)|(?:no|not)(?!\s+(?:over|under|more|less|above|below|only|higher|lower|sure|thanks|need|in|at|exactly|reason|budget|limit)\b))\s+(.*)/i;
const AFTER = /\b(?:keep|leave)\s+(.+?)\s+off\b/i;
const END = /\s+(?:under|below|over|above|with|within|please|then|but|in size|at (?:most|least)|and (?:show|find|check|do|can))\b/i;

function canonical(value) {
  return wordForm(value).replace(/\bdresses\b/g, 'dress').replace(/\b([a-z]{3,}[^s])s\b/g, '$1');
}

export function auditShoppingExclusions(message, hard) {
  const claimed = new Set([...(hard.excludeTerms ?? []), ...(hard.excludeColors ?? [])].map(canonical));
  const required = new Set();
  let unresolved = false;
  const clauses = String(message).replace(/\b(?:anything|everything|all)\s+but\b/gi, 'except')
    .split(/[.!?;](?!\d)|\bbut\b|\band\s+(?=(?:no|not|without|avoid|except|exclude)\b)/i);
  for (const clause of clauses) {
    const match = AFTER.exec(clause) ?? DIRECT.exec(clause) ?? NEGATED.exec(clause);
    if (!match || /\b(?:prefer(?:ably)?|ideally)\b/i.test(clause.slice(0, match.index))) continue;
    const target = match[1].split(END, 1)[0];
    for (const operand of target.split(/\s*(?:,|\b(?:and|or|nor)\b)\s*/i)) {
      const term = canonical(operand.replace(/^\s*(?:(?:the|a|an|any|for|anything|me)\s+)+/i, '')
        .replace(/\s+(?:ones?|items?|products?)\s*$/i, ''));
      if (!term) { unresolved = true; continue; }
      required.add(term);
    }
  }
  return { terms: [...required], covered: !unresolved && [...required].every((term) => claimed.has(term)) };
}
