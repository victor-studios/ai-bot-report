import { crawlers } from "@victor-studios/ai-crawlers";
import { classifyAll } from "./classify.js";
import { dayNumber, daysOf } from "./trend.js";

const tokens = new Map(crawlers.map(({ id, robotsTxt }) => [id, robotsTxt.token]));

function increment(counts, key) {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function topPaths(counts) {
  return [...counts]
    .sort(([a, aCount], [b, bCount]) => bCount - aCount || a.localeCompare(b))
    .slice(0, 10)
    .map(([path, requests]) => ({ path, requests }));
}

function requestTarget(target) {
  // Preserve the raw path spelling and query of absolute-form requests.
  const path = target.replace(/^https?:\/\/[^/?#]+/i, "").split("#", 1)[0];
  return path === "" || path.startsWith("?") ? `/${path}` : path;
}

/**
 * @param {{ since?: number, until?: number, showIps?: boolean, verify?: boolean, allows?: (token: string, path: string) => boolean }} options
 */
export function createReport({ since = -Infinity, until = Date.now() + 86_400_000, showIps = false, verify = false, allows } = {}) {
  const visits = new Map();
  let parsed = 0;
  let inPeriod = 0;
  let matched = 0;
  let from = Infinity;
  let to = -Infinity;

  return {
    /** @param {import("./parse.js").LogRecord} record */
    add(record) {
      parsed++;
      const time = record.time.getTime();
      // A date in the future is a mistake in the log, and would stretch every trend.
      if (time < since || time > until) return;
      inPeriod++;
      from = Math.min(time, from);
      to = Math.max(time, to);

      const claims = classifyAll(record.userAgent);
      if (!claims.length) return;
      matched++;
      const target = requestTarget(record.path);
      const path = target.split("?", 1)[0];

      for (const claim of claims) {
        const token = tokens.get(claim.id);
        if (!visits.has(claim.id)) {
          visits.set(claim.id, {
            ...claim, requests: 0, bytes: null, paths: new Map(), statuses: new Map(), days: new Map(),
            first: time, last: time, ips: showIps ? new Set() : null,
            clients: verify ? new Map() : null,
            robots: allows && token ? { checked: 0, disallowed: 0, paths: new Map() } : null,
          });
        }
        const visit = visits.get(claim.id);
        visit.requests++;
        if (record.bytes !== null) visit.bytes = (visit.bytes ?? 0) + record.bytes;
        visit.first = Math.min(time, visit.first);
        visit.last = Math.max(time, visit.last);
        increment(visit.paths, path);
        increment(visit.statuses, record.status);
        increment(visit.days, dayNumber(time));
        visit.ips?.add(record.ip);
        let disallowed = false;
        if (visit.robots && target.startsWith("/")) {
          visit.robots.checked++;
          disallowed = !allows(token, target);
          if (disallowed) {
            visit.robots.disallowed++;
            increment(visit.robots.paths, path);
          }
        }
        if (visit.clients) {
          const key = `${record.ip}\n${record.userAgent}`;
          let client = visit.clients.get(key);
          if (!client) {
            client = { id: claim.id, userAgent: record.userAgent, ip: record.ip, requests: 0, disallowed: visit.robots && 0 };
            visit.clients.set(key, client);
          }
          client.requests++;
          if (disallowed) client.disallowed++;
        }
      }
    },

    /** Every distinct crawler, address and User-Agent, for verifyClients. Empty unless verify is set. */
    clients() {
      return [...visits.values()].flatMap(({ clients }) => clients ? [...clients.values()] : []);
    },

    /** @param {number} skipped @param {Awaited<ReturnType<typeof import("./verify.js").verifyClients>>} [verification] */
    result(skipped = 0, verification) {
      const crawlers = [...visits.values()]
        .sort((a, b) => b.requests - a.requests || a.id.localeCompare(b.id))
        .map(({ paths, statuses, days, first, last, robots, ips, clients, ...visit }) => ({
          ...visit,
          uniquePaths: paths.size,
          topPaths: topPaths(paths),
          statuses: Object.fromEntries(statuses),
          firstSeen: new Date(first).toISOString(),
          lastSeen: new Date(last).toISOString(),
          days: daysOf(days),
          robots: robots && {
            checked: robots.checked,
            disallowed: robots.disallowed,
            topOffendingPaths: topPaths(robots.paths),
          },
          ...(verification && { verification: verification.crawlers.get(visit.id) }),
          ...(ips && { ips: [...ips].sort() }),
        }));
      // The first and last request of any kind, so that days without crawler visits count as empty.
      const period = inPeriod ? { from: new Date(from).toISOString(), to: new Date(to).toISOString() } : null;
      return { parsed, skipped, inPeriod, matched, ...(verification && { spoofed: verification.spoofed }), period, crawlers };
    },
  };
}
