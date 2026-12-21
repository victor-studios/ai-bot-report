import { crawlers } from "@victor-studios/ai-crawlers";
import { classifyAll } from "./classify.js";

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
 * @param {{ since?: number, showIps?: boolean, allows?: (token: string, path: string) => boolean }} options
 */
export function createReport({ since = -Infinity, showIps = false, allows } = {}) {
  const visits = new Map();
  let parsed = 0;
  let matched = 0;

  return {
    /** @param {import("./parse.js").LogRecord} record */
    add(record) {
      parsed++;
      const time = record.time.getTime();
      if (time < since) return;

      const claims = classifyAll(record.userAgent);
      if (!claims.length) return;
      matched++;
      const target = requestTarget(record.path);
      const path = target.split("?", 1)[0];

      for (const claim of claims) {
        const token = tokens.get(claim.id);
        if (!visits.has(claim.id)) {
          visits.set(claim.id, {
            ...claim, requests: 0, bytes: 0, paths: new Map(), statuses: new Map(),
            first: time, last: time, ips: showIps ? new Set() : null,
            robots: allows && token ? { checked: 0, disallowed: 0, paths: new Map() } : null,
          });
        }
        const visit = visits.get(claim.id);
        visit.requests++;
        visit.bytes += record.bytes;
        visit.first = Math.min(time, visit.first);
        visit.last = Math.max(time, visit.last);
        increment(visit.paths, path);
        increment(visit.statuses, record.status);
        visit.ips?.add(record.ip);
        if (visit.robots && target.startsWith("/")) {
          visit.robots.checked++;
          if (!allows(token, target)) {
            visit.robots.disallowed++;
            increment(visit.robots.paths, path);
          }
        }
      }
    },

    result(skipped = 0) {
      const crawlers = [...visits.values()]
        .sort((a, b) => b.requests - a.requests || a.id.localeCompare(b.id))
        .map(({ paths, statuses, first, last, robots, ips, ...visit }) => ({
          ...visit,
          uniquePaths: paths.size,
          topPaths: topPaths(paths),
          statuses: Object.fromEntries(statuses),
          firstSeen: new Date(first).toISOString(),
          lastSeen: new Date(last).toISOString(),
          robots: robots && {
            checked: robots.checked,
            disallowed: robots.disallowed,
            topOffendingPaths: topPaths(robots.paths),
          },
          ...(ips && { ips: [...ips].sort() }),
        }));
      return { parsed, skipped, matched, crawlers };
    },
  };
}
