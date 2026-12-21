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
