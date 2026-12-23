import { verifyRequest } from "@victor-studios/verify-ai-bot";

const verdicts = ["verified", "spoofed", "unverifiable"];
const parallelLookups = 16;

/**
 * Check every distinct client once and add up its requests by verdict.
 * @param {Iterable<{ id: string, userAgent: string, ip: string, requests: number, disallowed: number | null }>} clients
 * @param {{ dns?: boolean, verify?: typeof verifyRequest }} options
 * @returns {Promise<{ spoofed: number, crawlers: Map<string, Record<string, { requests: number, disallowed: number | null }>> }>}
 * `spoofed` counts a request that names several crawlers once.
 */
export async function verifyClients(clients, { dns = false, verify = verifyRequest } = {}) {
  const totals = new Map();
  let spoofed = 0;
  const checks = new Map();
  const queue = [...clients];
  let next = 0;

  async function work() {
    while (next < queue.length) {
      const { id, userAgent, ip, requests, disallowed } = queue[next++];
      const key = `${ip}\n${userAgent}`;
      const firstUse = !checks.has(key);
      if (firstUse) checks.set(key, verify({ userAgent, ip, dns }));
      const { verdict } = await checks.get(key);
      if (firstUse && verdict === "spoofed") spoofed += requests;
      if (!totals.has(id)) {
        totals.set(id, Object.fromEntries(verdicts.map((name) =>
          [name, { requests: 0, disallowed: disallowed === null ? null : 0 }])));
      }
      const total = totals.get(id)[verdict];
      total.requests += requests;
      if (disallowed !== null) total.disallowed += disallowed;
    }
  }

  await Promise.all(Array.from({ length: Math.min(parallelLookups, queue.length) }, work));
  return { spoofed, crawlers: totals };
}
