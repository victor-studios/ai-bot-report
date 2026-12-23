import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLog } from "../src/parse.js";

async function read(name) {
  const stats = { skipped: 0 };
  const records = [];
  for await (const record of parseLog(`test/fixtures/${name}`, stats)) records.push(record);
  return { records, skipped: stats.skipped };
}

test("reads Cloudflare Logpush lines with every timestamp format", async () => {
  const { records, skipped } = await read("cloudflare.log");
  assert.equal(skipped, 1);
  assert.deepEqual(records.map(({ time }) => time.toISOString()), Array(3).fill("2026-12-20T10:00:00.000Z"));
  assert.deepEqual(records[0], {
    time: new Date("2026-12-20T10:00:00Z"), ip: "192.0.2.10", method: "GET", path: "/about?x=1", status: 200,
    bytes: 120, userAgent: "Mozilla/5.0 (compatible; GPTBot/1.4; +https://openai.com/gptbot)",
  });
  assert.equal(records[1].path, "/private");
});

test("reads Vercel log drains, counting each request once and skipping lines that are not requests", async () => {
  const { records, skipped } = await read("vercel.log");
  assert.equal(skipped, 2);
  assert.deepEqual(records.map(({ requestId, path }) => [requestId, path]), [["a1", "/docs?page=2"], ["a2", "/logo.png"]]);
  assert.equal(records[0].bytes, null);
  assert.equal(records[0].userAgent, "GPTBot/1.4");
});
