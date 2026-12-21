import assert from "node:assert/strict";
import { test } from "node:test";
import { createReport } from "../src/report.js";
import { parseRobots } from "../src/robots.js";

test("checks each crawler's rules against the original query and caps path rankings", () => {
  const allows = parseRobots(`
User-agent: GPTBot
Disallow: /*?preview=1$
User-agent: ClaudeBot
Disallow: /
Allow: /docs/00
`);
  const report = createReport({ allows });
  for (let index = 0; index < 12; index++) {
    report.add({
      time: new Date("2026-12-20T10:00:00Z"),
      ip: "192.0.2.10",
      method: "GET",
      path: `https://example.com/docs/${String(index).padStart(2, "0")}?preview=1`,
      status: 200,
      bytes: 10,
      userAgent: "GPTBot/1.0 ClaudeBot/1.0 Claude-Agent/1.0",
    });
  }
  const { crawlers } = report.result();
  const [agent, claude, gpt] = crawlers;
  assert.equal(agent.robots, null);
  assert.equal(claude.robots.disallowed, 11);
  assert.equal(gpt.robots.disallowed, 12);
  assert.equal(gpt.uniquePaths, 12);
  assert.equal(gpt.topPaths.length, 10);
  assert.equal(gpt.robots.topOffendingPaths.length, 10);
  assert.deepEqual(gpt.topPaths[0], { path: "/docs/00", requests: 1 });
});
