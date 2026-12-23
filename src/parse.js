import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { compose } from "node:stream";
import { createGunzip } from "node:zlib";

/**
 * @typedef {{ time: Date, ip: string, method: string, path: string,
 *   status: number, bytes: number | null, userAgent: string, requestId?: string }} LogRecord
 */

const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const accessLine = /^(\S+)\s+\S+\s+\S+\s+\[([^\]]+)\]\s+"((?:\\.|[^"\\])*)"\s+(\d{3})\s+(\d+|-)(?:\s+"(?:\\.|[^"\\])*"\s+"((?:\\.|[^"\\])*)")?\s*$/;

function apacheTime(value) {
  const date = /^(\d{2})\/([A-Z][a-z]{2})\/(\d{4}):(\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2})$/.exec(value);
  if (!date) return new Date(NaN);
  const [, day, month, year, clock, offset, minutes] = date;
  const monthNumber = months.indexOf(month) + 1;
  const calendar = `${year}-${String(monthNumber).padStart(2, "0")}-${day}`;
  const midnight = new Date(calendar);
  if (!monthNumber || !Number.isFinite(+midnight) || !midnight.toISOString().startsWith(calendar)) {
    return new Date(NaN);
  }
  return new Date(`${calendar}T${clock}${offset}:${minutes}`);
}

function unescapeField(value) {
  return value.replace(/\\(?:x([0-9a-f]{2})|(["\\]))/gi,
    (_, hex, escaped) => hex ? String.fromCharCode(Number.parseInt(hex, 16)) : escaped);
}

/** @returns {LogRecord | null} */
function parseAccessLine(line) {
  const fields = accessLine.exec(line);
  if (!fields) return null;
  const [, ip, date, request, status, bytes, userAgent = ""] = fields;
  const parts = /^(\S+) (\S+)(?: HTTP\/\d+(?:\.\d+)?)?$/.exec(request);
  if (!parts) return null;
  return {
    time: apacheTime(date),
    ip,
    method: parts[1],
    path: unescapeField(parts[2]),
    status: Number(status),
    bytes: bytes === "-" ? 0 : Number(bytes),
    userAgent: userAgent === "-" ? "" : unescapeField(userAgent),
  };
}

function joinAgents(agent) {
  return Array.isArray(agent) ? agent.filter((value) => typeof value === "string").join(" ")
    : typeof agent === "string" ? agent : "";
}

/** Cloudflare writes RFC 3339 text, Unix seconds or Unix nanoseconds, depending on the Logpush job. */
function cloudflareTime(value) {
  if (typeof value === "string" && /^\d{4}-/.test(value)) return new Date(value);
  const time = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof time !== "number") return new Date(NaN);
  return new Date(time > 1e17 ? time / 1e6 : time * 1000);
}

/** @returns {LogRecord} */
function parseCloudflare(entry) {
  return {
    time: cloudflareTime(entry.EdgeStartTimestamp),
    ip: entry.ClientIP,
    method: entry.ClientRequestMethod,
    path: entry.ClientRequestURI ?? entry.ClientRequestPath,
    status: entry.EdgeResponseStatus,
    bytes: entry.EdgeResponseBytes ?? null,
    userAgent: joinAgents(entry.ClientRequestUserAgent),
  };
}

/** Vercel log drains do not include the response size. @returns {LogRecord} */
function parseVercel({ proxy, requestId }) {
  return {
    time: new Date(proxy.timestamp),
    ip: proxy.clientIp,
    method: proxy.method,
    path: proxy.path,
    status: proxy.statusCode,
    bytes: null,
    userAgent: joinAgents(proxy.userAgent),
    ...(typeof requestId === "string" && requestId && { requestId }),
  };
}

/** @returns {LogRecord | null} */
function parseJsonLine(line) {
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  if (entry.EdgeStartTimestamp !== undefined) return parseCloudflare(entry);
  if (entry.proxy && typeof entry.proxy === "object") return parseVercel(entry);
  return parseCaddy(entry);
}

/** @returns {LogRecord} */
function parseCaddy(entry) {
  const request = entry?.request;
  const agent = Object.entries(request?.headers ?? {}).find(([key]) => key.toLowerCase() === "user-agent")?.[1];
  return {
    time: new Date(typeof entry?.ts === "number" ? entry.ts * 1000 : NaN),
    ip: request?.client_ip || request?.remote_ip,
    method: request?.method,
    path: request?.uri,
    status: entry?.status,
    bytes: entry?.size,
    userAgent: joinAgents(agent),
  };
}

/** @param {string} line @returns {LogRecord | null} */
export function parseLine(line) {
  const record = line.trimStart().startsWith("{") ? parseJsonLine(line) : parseAccessLine(line);
  if (!record || !Number.isFinite(+record.time) ||
    ![record.ip, record.method, record.path].every((value) => typeof value === "string" && value.length > 0) ||
    !Number.isInteger(record.status) || record.status < 100 || record.status > 599 ||
    (record.bytes !== null && (!Number.isSafeInteger(record.bytes) || record.bytes < 0))) return null;
  return record;
}

/**
 * Stream parsed records and increment the caller's skipped-line counter.
 * @param {string} file
 * @param {{ skipped: number }} stats
 * @returns {AsyncGenerator<LogRecord>}
 */
export async function* parseLog(file, stats = { skipped: 0 }) {
  const source = createReadStream(file);
  const input = /\.gz$/i.test(file) ? compose(source, createGunzip()) : source;
  const lines = createInterface({ input, crlfDelay: Infinity });
  // Vercel writes several entries for one request, for example for middleware and for a function.
  const seen = new Set();
  try {
    for await (const line of lines) {
      const record = parseLine(line);
      if (!record) {
        stats.skipped++;
        continue;
      }
      if (record.requestId) {
        if (seen.has(record.requestId)) continue;
        seen.add(record.requestId);
        // Entries for one request are close together, so only recent ids are kept.
        if (seen.size > 10_000) seen.delete(seen.values().next().value);
      }
      yield record;
    }
  } finally {
    lines.close();
    input.destroy();
  }
}
