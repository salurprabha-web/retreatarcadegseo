/**
 * Quality checks used before any AI text is saved. They block real marketing claims ("the best photo booth in
 * Vijayawada", "500+ events", "guaranteed") but not ordinary product facts ("for players above 10 years",
 * "works best in a dark corner"), which used to make some products fail in every city.
 */

/** "best" is a claim about the company unless it describes how the product is used */
export function hasBannedClaim(text: string) {
  const t = String(text || '');
  if (/\b(number one|no\.? ?1|#1|guarantee[sd]?|guaranteeing)\b/i.test(t)) return true;
  if (/\bleading\b(?!\s+(lines?|edge|light|role|up to|to)\b)/i.test(t)) return true;
  const re = /\bbest\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const before = t.slice(Math.max(0, m.index - 24), m.index);
    const after = t.slice(m.index + 4, m.index + 28);
    const usage = /\b(works?|looks?|performs?|runs?|shows?|suits?|fits?|done|played|enjoyed|seen|placed)\s+$/i.test(before)
      || /^\s+(results?|suited|placed|time|way|when|if|indoors|outdoors|after dark|in (a |the )?(dark|low|dim)|for (kids|children|adults|teams|groups|small|large|indoor|outdoor))/i.test(after);
    if (!usage) return true;
  }
  return false;
}

/** "500+ events", "10 years of experience" are invented; "players above 10 years", "ages 12 years and up" are facts */
export function hasInventedStat(text: string) {
  const t = String(text || '');
  const re = /\b\d{2,}\+?\s*(events|clients|years|customers)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const before = t.slice(Math.max(0, m.index - 28), m.index);
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 20);
    const isAge = /years/i.test(m[1])
      && (/\b(above|over|under|below|aged?|ages|age group of|minimum|min\.?|from|between|and|to|kids|children|participants?|players?)\s*$/i.test(before) || /^\s*(old|of age|and (above|older|up)|\+|or (older|above))/i.test(after));
    if (!isAge) return true;
  }
  return false;
}
