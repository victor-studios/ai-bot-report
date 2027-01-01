import { createReadStream } from "node:fs";
import { isIP } from "node:net";
import { createInterface } from "node:readline";
import { compose } from "node:stream";
import { createGunzip } from "node:zlib";

/**
 * @typedef {{ time: Date, ip: string, method: string, path: string,
 *   status: number, bytes: number | null, userAgent: string, requestId?: string }} LogRecord
 */

const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const accessLine = /^(\S+)\s([^"]*?)\s\[([^\][]+)\]\s+"((?:\\.|[^"\\])*)"\s+(\d{3})\s+(\d+|-)(?:\s+"(?:\\.|[^"\\])*"\s+"((?:\\.|[^"\\])*)"(?:\s.*)?)?\s*$/;
const loadBalancerLine = /^(?:(?:https?|h2|grpcs|wss?)\s+)?(\d{4}-\d{2}-\d{2}T\S+Z)\s+\S+\s+(\S+):\d+\s+(?:\S+\s+){4}(\d{3})\s+\S+\s+\d+\s+(\d+)\s+"((?:\\.|[^"\\])*)"\s+"((?:\\.|[^"\\])*)"/;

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

/** The path can hold spaces, because servers log a malformed request line as it arrived. */
function splitRequest(request) {
  const parts = /^([^\s-]\S*) (\S.*?)(?: HTTP\/\d+(?:\.\d+)?)?$/.exec(request);
  return parts && { method: parts[1], path: unescapeField(parts[2]) };
}

function userAgentField(value = "") {
  return value === "-" ? "" : unescapeField(value);
}

/**
 * Common and combined logs. Fields after the User-Agent are ignored, such as the
 * X-Forwarded-For that nginx's own configuration file adds.
 * @returns {LogRecord | null}
 */
function parseAccessLine(line) {
  const fields = accessLine.exec(line);
  if (!fields) return null;
  const [, first, identity, date, request, status, bytes, userAgent] = fields;
  const target = splitRequest(request);
  if (!target) return null;
  // Apache's vhost_combined format starts with the name of the site.
  const second = identity.trimStart().split(/\s/, 1)[0];
  return {
    time: apacheTime(date),
    ip: !isIP(first) && isIP(second) ? second : first,
    ...target,
    status: Number(status),
    bytes: bytes === "-" ? 0 : Number(bytes),
    userAgent: userAgentField(userAgent),
  };
}

/** AWS Application Load Balancer, and Classic Load Balancer, which has no type field. @returns {LogRecord | null} */
function parseLoadBalancerLine(line) {
  const fields = loadBalancerLine.exec(line);
  if (!fields) return null;
  const [, time, client, status, bytes, request, userAgent] = fields;
  const target = splitRequest(request);
  if (!target) return null;
  return {
    time: new Date(time),
    ip: client.replace(/^\[(.*)\]$/, "$1"),
    ...target,
    status: Number(status),
    bytes: Number(bytes),
    userAgent: userAgentField(userAgent),
  };
}

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * W3C extended logs. The `#Fields:` line names the columns.
 * CloudFront separates them with tabs and URL-encodes the User-Agent. IIS uses spaces, and writes "+" for a space.
 * @param {string} line @param {readonly string[]} columns @returns {LogRecord | null}
 */
function parseW3cLine(line, columns) {
  const tabs = line.includes("\t");
  const values = line.trimEnd().split(tabs ? "\t" : " ");
  if (values.length !== columns.length) return null;
  const field = (name) => {
    const value = values[columns.indexOf(name)];
    return value === "-" ? undefined : value;
  };
  const query = field("cs-uri-query");
  const path = field("cs-uri-stem");
  const agent = field("cs(user-agent)") ?? "";
  return {
    time: new Date(`${field("date")}T${field("time")}Z`),
    ip: field("c-ip"),
    method: field("cs-method"),
    path: path && query ? `${path}?${query}` : path,
    status: Number(field("sc-status")),
    bytes: field("sc-bytes") === undefined ? null : Number(field("sc-bytes")),
    userAgent: tabs ? decode(agent) : agent.replaceAll("+", " "),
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

/**
 * @param {string} line
 * @param {readonly string[]} [columns] Column names from the `#Fields:` line of a W3C log.
 * @returns {LogRecord | null}
 */
export function parseLine(line, columns) {
  const record = line.trimStart().startsWith("{") ? parseJsonLine(line)
    : columns ? parseW3cLine(line, columns)
      : parseAccessLine(line) ?? parseLoadBalancerLine(line);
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
  let columns;
  try {
    for await (const line of lines) {
      const directive = /^\uFEFF?#(Version|Software|Date|Start-Date|End-Date|Remark|Fields):(.*)$/i.exec(line);
      if (directive) {
        // IIS repeats the header when the service restarts, and the columns can change.
        if (directive[1].toLowerCase() === "fields") columns = directive[2].trim().toLowerCase().split(/\s+/);
        continue;
      }
      const record = parseLine(line, columns);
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
