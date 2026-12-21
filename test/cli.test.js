import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const fixtures = ["combined.log.gz", "common.log", "caddy.log"].map((name) => `test/fixtures/${name}`);
const robots = ["--robots", "test/fixtures/robots.txt"];

function run(...args) {
  const result = spawnSync(process.execPath, ["bin/ai-bot-report.js", ...args], { encoding: "utf8" });
  assert.ifError(result.error);
  return result;
}

test("aggregates multiple logs with robots, without exposing client addresses", () => {
  const result = run(...fixtures, ...robots, "--json");
  assert.equal(result.status, 0, result.stderr);
  const { parsed, skipped, matched, crawlers } = JSON.parse(result.stdout);
  assert.deepEqual({ parsed, skipped, matched }, { parsed: 6, skipped: 1, matched: 4 });
  assert.deepEqual(crawlers[0], {
    id: "gptbot", operator: "OpenAI", purpose: ["training"], requests: 3, bytes: 145,
    uniquePaths: 2, topPaths: [{ path: "/about", requests: 2 }, { path: "/private", requests: 1 }],
    statuses: { 200: 1, 304: 1, 403: 1 },
    firstSeen: "2026-12-20T10:00:00.000Z", lastSeen: "2026-12-20T10:02:00.000Z",
    robots: { checked: 3, disallowed: 1, topOffendingPaths: [{ path: "/private", requests: 1 }] },
  });
  assert.equal(crawlers[1].requests, 2);
  assert.equal(crawlers[1].robots.disallowed, 0);
  assert.doesNotMatch(result.stdout, /192\.0\.2\.|198\.51\.100\.|203\.0\.113\./);
});

test("prints a table with optional client addresses and filters by age", () => {
  const table = run(...fixtures, ...robots, "--show-ips");
  assert.equal(table.status, 0, table.stderr);
  assert.match(table.stdout, /Crawler\s+Operator\s+Purpose\s+Requests/);
  assert.match(table.stdout, /IPs\s+192\.0\.2\.10/);
  assert.match(table.stdout, /203\.0\.113\.11/);
  const recent = run(...fixtures, "--since", "1s", "--json");
  assert.equal(recent.status, 0, recent.stderr);
  assert.equal(JSON.parse(recent.stdout).matched, 0);
});

test("exits nonzero for unreadable logs and robots files", () => {
  for (const args of [
    ["test/fixtures/missing.log"],
    ["test/fixtures/missing.log.gz"],
    [fixtures[0], "--robots", "test/fixtures/missing.txt"],
  ]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Cannot read/);
  }
});
