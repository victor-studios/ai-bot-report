import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLine, parseLog } from "../src/parse.js";

async function readFixture(name) {
  const stats = { skipped: 0 };
  const records = [];
  for await (const record of parseLog(`test/fixtures/${name}`, stats)) records.push(record);
  return { records, skipped: stats.skipped };
}

test("reads combined logs and counts malformed lines, with or without gzip", async () => {
  const combined = await readFixture("combined.log");
  assert.equal(combined.records.length, 4);
  assert.equal(combined.skipped, 1);
  assert.deepEqual(combined.records[0], {
    time: new Date("2026-12-20T10:00:00Z"), ip: "192.0.2.10", method: "GET",
    path: "/private?from=home", status: 403, bytes: 25, userAgent: "GPTBot/1.0",
  });
  assert.deepEqual(await readFixture("combined.log.gz"), combined);
});

test("reads common logs without user agents or response bytes", async () => {
  const { records, skipped } = await readFixture("common.log");
  assert.equal(skipped, 0);
  assert.deepEqual(records, [{
    time: new Date("2026-12-20T04:00:00Z"), ip: "198.51.100.10", method: "HEAD",
    path: "/", status: 200, bytes: 0, userAgent: "",
  }]);
});

test("reads Caddy's fractional epoch timestamp and client IP", async () => {
  const { records, skipped } = await readFixture("caddy.log");
  assert.equal(skipped, 0);
  assert.deepEqual(records, [{
    time: new Date("2026-12-20T10:05:00.125Z"), ip: "203.0.113.11", method: "GET",
    path: "/private/public", status: 200, bytes: 400, userAgent: "ClaudeBot/1.0",
  }]);
});

test("skips invalid timestamps and incomplete records", () => {
  assert.equal(parseLine('192.0.2.10 - - [30/Feb/2026:12:00:00 +0000] "GET / HTTP/1.1" 200 -'), null);
  assert.equal(parseLine('{"ts":1,"status":200,"size":10,"request":{"uri":"/"}}'), null);
  assert.equal(parseLine("{ malformed"), null);
});

/** The parts of each record that differ between formats. */
const summary = ({ records, skipped }) => ({
  skipped,
  records: records.map(({ time, ip, method, path, status, bytes, userAgent }) =>
    [time.toISOString(), ip, method, path, status, bytes, userAgent]),
});

test("reads combined logs with extra fields after the User-Agent, as in nginx's own configuration file", async () => {
  assert.deepEqual(summary(await readFixture("nginx-main.log")), {
    skipped: 0,
    records: [
      ["2026-12-20T10:00:00.000Z", "192.0.2.10", "GET", "/private", 403, 25, "GPTBot/1.0"],
      ["2026-12-20T10:01:00.000Z", "192.0.2.11", "GET", "/a file.html", 200, 40, "ClaudeBot/1.0"],
    ],
  });
});

test("reads the client address, not the site name, from Apache's vhost_combined logs", async () => {
  assert.deepEqual(summary(await readFixture("vhost-combined.log")), {
    skipped: 0,
    records: [
      ["2026-12-20T10:00:00.000Z", "192.0.2.10", "GET", "/private", 403, 25, "GPTBot/1.0"],
      ["2026-12-20T10:01:00.000Z", "2001:db8::10", "GET", "/", 200, 40, "ClaudeBot/1.0"],
    ],
  });
  // With host name lookups, the first field is the client's name.
  assert.equal(parseLine('crawler.example.com - - [20/Dec/2026:10:00:00 +0000] "GET / HTTP/1.1" 200 1 "-" "GPTBot/1.0"').ip, "crawler.example.com");
});

test("reads CloudFront logs, plain and gzipped", async () => {
  const cloudfront = await readFixture("cloudfront.log");
  assert.deepEqual(summary(cloudfront), {
    skipped: 0,
    records: [
      ["2026-12-20T10:00:00.000Z", "192.0.2.10", "GET", "/private?from=home", 403, 512,
        "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)"],
      ["2026-12-20T10:01:00.000Z", "2001:db8::10", "GET", "/caf%C3%A9", 200, 2048, "ClaudeBot/1.0"],
    ],
  });
  assert.deepEqual(await readFixture("cloudfront.log.gz"), cloudfront);
});

test("reads AWS load balancer logs and skips requests that were not valid HTTP", async () => {
  assert.deepEqual(summary(await readFixture("load-balancer.log")), {
    skipped: 1,
    records: [
      ["2026-12-20T10:00:00.186Z", "192.0.2.10", "GET", "https://www.example.com:443/private?from=home", 200, 57, "GPTBot/1.0"],
      ["2026-12-20T10:01:00.000Z", "2001:db8::10", "GET", "https://www.example.com:443/", 503, 257, "ClaudeBot/1.0"],
      ["2026-12-20T10:02:00.000Z", "192.0.2.11", "GET", "http://www.example.com:80/about", 200, 29, "GPTBot/1.0"],
    ],
  });
});

test("reads IIS logs, also when the columns change halfway", async () => {
  assert.deepEqual(summary(await readFixture("iis.log")), {
    skipped: 1,
    records: [
      ["2026-12-20T10:00:00.000Z", "192.0.2.10", "GET", "/private?from=home", 403, null,
        "Mozilla/5.0 (compatible; GPTBot/1.2;  https://openai.com/gptbot)"],
      ["2026-12-20T10:01:00.000Z", "192.0.2.11", "GET", "/about", 200, 1024, "ClaudeBot/1.0"],
    ],
  });
});

test("stays fast on long hostile lines", () => {
  const long = 100_000;
  const lines = [
    `192.0.2.10 ${" ".repeat(long)}`, `192.0.2.10 -${" [".repeat(long)}`, `192.0.2.10 - -${" [a]".repeat(long)}`,
    `192.0.2.10 - - [20/Dec/2026:10:00:00 +0000] "GET ${"/ HTTP/1".repeat(long)}" 200 1 "-" "${"\\".repeat(long)}`,
    `h2 2026-12-20T10:01:00Z ${"a ".repeat(long)}`,
  ];
  const start = performance.now();
  for (const line of lines) parseLine(line);
  assert.ok(performance.now() - start < 2000);
});
