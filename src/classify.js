import { match, matchAll } from "@victor-studios/ai-crawlers";

/** @typedef {{ id: string, operator: string, purpose: readonly string[] }} Crawler */

/** @param {ReturnType<typeof matchAll>[number]} crawler @returns {Crawler} */
function describe({ id, operator, purposes }) {
  return { id, operator, purpose: purposes };
}

/** @param {string} userAgent @returns {Crawler | null} */
export function classify(userAgent) {
  const crawler = match(userAgent);
  return crawler ? describe(crawler) : null;
}

/** @param {string} userAgent @returns {Crawler[]} */
export function classifyAll(userAgent) {
  return matchAll(userAgent).map(describe);
}
