import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    days: [{ date: "2026-12-20", requests: 3 }],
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

test("writes an HTML report with verified and spoofed totals", async () => {
  const folder = await mkdtemp(join(tmpdir(), "ai-bot-report-"));
  try {
    const file = join(folder, "report.html");
    const result = run(...fixtures, ...robots, "--verify", "--html", file);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Requests\s+Verified\s+Spoofed\s+Unverifiable/);
    assert.match(result.stdout, /Disallowed {2}verified \(0\), spoofed \(1\), unverifiable \(0\)/);
    assert.match(await readFile(file, "utf8"), /^<!doctype html>/);
    const failed = run(...fixtures, "--html", join(folder, "missing", "report.html"));
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /Cannot write/);
  } finally {
    await rm(folder, { recursive: true });
  }
});

test("fetches robots.txt by URL and stops when the server has none", async () => {
  const server = createServer((request, response) => {
    if (request.url === "/robots.txt") return response.end("User-agent: *\nDisallow: /about\n");
    response.statusCode = 404;
    response.end();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const site = `http://127.0.0.1:${server.address().port}`;
  // The server runs in this process, so the command must not block it.
  const runAsync = async (url) => {
    const child = spawn(process.execPath, ["bin/ai-bot-report.js", fixtures[0], "--robots", url, "--json"]);
    const output = { stdout: "", stderr: "" };
    for (const name of ["stdout", "stderr"]) child[name].on("data", (data) => { output[name] += data; });
    const [status] = await once(child, "close");
    return { ...output, status };
  };
  try {
    const found = await runAsync(`${site}/robots.txt`);
    assert.equal(found.status, 0, found.stderr);
    assert.ok(JSON.parse(found.stdout).crawlers.some(({ robots }) => robots.disallowed > 0));
    const missing = await runAsync(`${site}/other.txt`);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /the server answered 404/);
  } finally {
    server.close();
  }
});

test("exits nonzero for wrong options", () => {
  for (const args of [[], ["--bogus"], [fixtures[0], "--since", "soon"]]) {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Usage:/);
  }
  assert.equal(run("--help").status, 0);
});

test("prints the trend, writes Markdown and reads log paths from a file", async () => {
  const folder = await mkdtemp(join(tmpdir(), "ai-bot-report-"));
  try {
    const line = (day) => `192.0.2.10 - - [${day}/Dec/2026:10:00:00 +0000] "GET / HTTP/1.1" 200 1 "-" "GPTBot/1.4"\n`;
    await writeFile(join(folder, "a.log"), line(20));
    await writeFile(join(folder, "b.log"), line(22) + line(22));
    await writeFile(join(folder, "list"), `${join(folder, "a.log")}\n${join(folder, "b.log")}\n`);
    const result = run("--files-from", join(folder, "list"), "--markdown", join(folder, "summary.md"));
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Per day {2}▅▁█ {2}from 2026-12-20/);
    assert.match(await readFile(join(folder, "summary.md"), "utf8"), /\| gptbot \| OpenAI \| training \| 3 \| ▅▁█ \|/);
    await writeFile(join(folder, "list"), "\n");
    assert.equal(run("--files-from", join(folder, "list")).status, 1);
  } finally {
    await rm(folder, { recursive: true });
  }
});
