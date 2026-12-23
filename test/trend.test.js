import assert from "node:assert/strict";
import { test } from "node:test";
import { renderHtml } from "../src/html.js";
import { renderMarkdown } from "../src/markdown.js";
import { createReport } from "../src/report.js";
import { sparkline, trend } from "../src/trend.js";

const visit = (time, userAgent = "GPTBot/1.4", path = "/") =>
  ({ time: new Date(time), ip: "192.0.2.10", method: "GET", path, status: 200, bytes: 1, userAgent });

function report(...visits) {
  const result = createReport();
  for (const entry of visits) result.add(entry);
  return result.result();
}

test("counts UTC days and fills the empty ones across the whole log", () => {
  const result = report(
    visit("2026-12-17T12:00:00Z", "Mozilla/5.0"),
    visit("2026-12-18T23:30:00-05:00"),
    visit("2026-12-19T00:00:00Z"),
    visit("2026-12-21T12:00:00Z"),
    visit("2026-12-22T12:00:00Z", "Mozilla/5.0"),
  );
  assert.deepEqual(result.period, { from: "2026-12-17T12:00:00.000Z", to: "2026-12-22T12:00:00.000Z" });
  assert.deepEqual(result.crawlers[0].days, [{ date: "2026-12-19", requests: 2 }, { date: "2026-12-21", requests: 1 }]);
  const { unit, steps } = trend(result.crawlers[0].days, result.period);
  assert.equal(unit, "day");
  assert.deepEqual(steps.map(({ requests }) => requests), [0, 0, 2, 0, 1, 0]);
  assert.equal(sparkline(steps), "▁▁█▁▅▁");
  const html = renderHtml(result);
  assert.match(html, /aria-label="Requests per day, 2026-12-17 to 2026-12-22, highest 2"/);
  assert.deepEqual([...html.matchAll(/<rect x="(\d+)" y="(\d+)" width="8" height="(\d+)"/g)].map((bar) => bar.slice(1).map(Number)),
    [[21, 0, 60], [41, 30, 30]]);
});

test("never loses a request and never exceeds the limit, whatever the period", () => {
  for (const length of [1, 2, 61, 62, 63, 100, 434, 435, 5000, 40_000]) {
    const start = Date.UTC(1995, 0, 1);
    const days = Array.from({ length }, (_, index) =>
      ({ date: new Date(start + index * 86_400_000).toISOString().slice(0, 10), requests: 1 }));
    const { unit, steps } = trend(days, { from: days[0].date, to: days.at(-1).date });
    assert.equal(steps.reduce((sum, { requests }) => sum + requests, 0), length);
    assert.ok(steps.length <= 62, `${length} days gave ${steps.length} steps`);
    assert.equal(steps[0].date, days[0].date);
    assert.equal(unit, length <= 62 ? "day" : length <= 434 ? "week" : `${Math.ceil(length / 62)} days`);
    if (steps.length > 2) assert.equal(new Set(steps.slice(1).map(({ requests }) => requests)).size, 1);
  }
});

test("leaves the chart out for a single day and handles an empty log", () => {
  assert.doesNotMatch(renderHtml(report(visit("2026-12-20T10:00:00Z"))), /<svg/);
  const empty = report();
  assert.equal(empty.period, null);
  assert.match(renderHtml(empty), /No crawler visits matched/);
  assert.match(renderMarkdown(empty), /No crawler visits matched/);
});

test("the Markdown summary holds no address and no text from the log", () => {
  const markdown = renderMarkdown(report(
    visit("2026-12-20T10:00:00Z", "GPTBot/1.4 secret-agent", "/reset/secret-token|<b>"),
    visit("2026-12-21T10:00:00Z", "ClaudeBot/1.0"),
  ));
  assert.doesNotMatch(markdown, /secret|192\.0\.2|<b>/);
  assert.match(markdown, /\| gptbot \| OpenAI \| training \| 1 \| █▁ \|/);
  assert.match(markdown, /\| Crawler \| Operator \| Purpose \| Requests \| Per day \|\n\| --- \| --- \| --- \| ---: \| --- \|/);
});

test("a wrong date in the future does not stretch the trend", () => {
  const result = report(visit("2026-12-20T10:00:00Z"), visit("2026-12-21T10:00:00Z"), visit("2099-01-01T00:00:00Z", "Mozilla/5.0"));
  assert.equal(result.period.to, "2026-12-21T10:00:00.000Z");
  assert.equal(result.parsed - result.inPeriod, 1);
});
