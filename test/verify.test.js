import assert from "node:assert/strict";
import { test } from "node:test";
import { getCrawler, ipRanges } from "@victor-studios/ai-crawlers";
import { renderHtml } from "../src/html.js";
import { createReport } from "../src/report.js";
import { parseRobots } from "../src/robots.js";
import { verifyClients } from "../src/verify.js";

const openAi = ipRanges[getCrawler("gptbot").verification.ipRanges[0].snapshot].ipv4[0].split("/")[0];
const visit = (ip, path, userAgent = "GPTBot/1.4") => ({
  time: new Date("2026-12-20T10:00:00Z"), ip, method: "GET", path, status: 200, bytes: null, userAgent,
});

function sampleReport(options) {
  const report = createReport({ verify: true, allows: parseRobots("User-agent: *\nDisallow: /private"), ...options });
  report.add(visit(openAi, "/"));
  report.add(visit(openAi, "/about"));
  report.add(visit("192.0.2.10", "/private/<script>alert(1)</script>"));
  report.add(visit("192.0.2.10", "/", "AI2Bot"));
  return report;
}

test("separates an operator's requests from spoofed ones, with their robots.txt totals", async () => {
  const report = sampleReport();
  const { crawlers } = report.result(0, await verifyClients(report.clients()));
  const [gptbot, ai2bot] = crawlers;
  assert.deepEqual(gptbot.verification, {
    verified: { requests: 2, disallowed: 0 },
    spoofed: { requests: 1, disallowed: 1 },
    unverifiable: { requests: 0, disallowed: 0 },
  });
  assert.equal(ai2bot.verification.unverifiable.requests, 1);
  assert.equal("clients" in gptbot, false);
  assert.equal(gptbot.bytes, null);
});

test("checks each address and User-Agent once and passes the DNS option on", async () => {
  const calls = [];
  const verify = async (request) => {
    calls.push(request);
    return { verdict: "verified" };
  };
  const client = { userAgent: "Googlebot GPTBot", ip: "192.0.2.1", requests: 2, disallowed: null };
  const totals = await verifyClients([{ ...client, id: "gptbot" }, { ...client, id: "googlebot" }], { dns: true, verify });
  assert.deepEqual(calls, [{ userAgent: client.userAgent, ip: client.ip, dns: true }]);
  assert.deepEqual(totals.crawlers.get("googlebot").verified, { requests: 2, disallowed: null });
});

test("renders one self-contained page and escapes text from the log", async () => {
  const report = sampleReport();
  const html = renderHtml(report.result(0, await verifyClients(report.clients())));
  assert.doesNotMatch(html, /<script|<link|<img|src=/i);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Verified[\s\S]*Spoofed[\s\S]*Unverifiable/);
  assert.doesNotMatch(html, /192\.0\.2\.10/);
  assert.ok(!html.includes(openAi));
  assert.match(renderHtml(createReport().result()), /No crawler visits matched/);
});

test("says how many requests the date filter left out", () => {
  const report = createReport({ since: Date.parse("2026-12-20T09:00:00Z") });
  report.add(visit("192.0.2.10", "/"));
  report.add({ ...visit("192.0.2.10", "/"), time: new Date("2026-11-01T00:00:00Z") });
  assert.match(renderHtml(report.result()), /1 of 1 requests named a known crawler\. 1 requests outside the period were left out\./);
});

test("counts a spoofed request once when it names several crawlers", async () => {
  const report = createReport({ verify: true });
  report.add(visit("192.0.2.10", "/", "GPTBot/1.4 ClaudeBot/1.0"));
  const { matched, spoofed, crawlers } = report.result(0, await verifyClients(report.clients()));
  assert.equal(matched, 1);
  assert.equal(spoofed, 1);
  assert.deepEqual(crawlers.map(({ verification }) => verification.spoofed.requests), [1, 1]);
});
