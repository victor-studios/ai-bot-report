#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { parseLog } from "../src/parse.js";
import { renderHtml } from "../src/html.js";
import { renderMarkdown } from "../src/markdown.js";
import { createReport } from "../src/report.js";
import { parseRobots } from "../src/robots.js";
import { sparkline, trend } from "../src/trend.js";
import { verifyClients } from "../src/verify.js";

const usage = "Usage: ai-bot-report <log...> [--files-from file] [--robots file|url] [--verify] [--dns] [--html file] [--markdown file] [--json] [--since 7d] [--show-ips]";
const units = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

function optionsFromArgs() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "files-from": { type: "string" },
      robots: { type: "string" },
      verify: { type: "boolean" },
      dns: { type: "boolean" },
      html: { type: "string" },
      markdown: { type: "string" },
      json: { type: "boolean" },
      since: { type: "string" },
      "show-ips": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return null;
  if (!positionals.length && values["files-from"] === undefined) throw new Error("Supply at least one access log.");
  let since;
  if (values.since !== undefined) {
    const duration = /^(\d+)([smhdw])$/.exec(values.since);
    const milliseconds = duration && Number(duration[1]) * units[duration[2]];
    if (!Number.isSafeInteger(milliseconds)) {
      throw new Error("--since needs a duration such as 7d, 24h, or 30m.");
    }
    since = Date.now() - milliseconds;
  }
  return {
    files: positionals, filesFrom: values["files-from"], robots: values.robots, verify: values.verify || values.dns, dns: values.dns,
    html: values.html, markdown: values.markdown, json: values.json, since, showIps: values["show-ips"],
  };
}

async function readRobots(source) {
  if (!/^https?:\/\//i.test(source)) return readFile(source, "utf8");
  const response = await fetch(source, {
    headers: { "user-agent": "ai-bot-report (+https://github.com/victor-studios/ai-bot-report)" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`the server answered ${response.status}`);
  if (/^text\/html\b/i.test(response.headers.get("content-type") ?? "")) throw new Error("the server sent an HTML page");
  return response.text();
}

function safeText(value) {
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, (character) =>
    `\\x${character.charCodeAt(0).toString(16).padStart(2, "0")}`);
}

function printTable(result) {
  console.log(`Parsed ${result.parsed} | Skipped ${result.skipped} | Matched ${result.matched}`);
  if (!result.crawlers.length) {
    console.log("No crawler visits matched.");
    return;
  }

  const verified = result.crawlers.some((crawler) => crawler.verification);
  const rows = [
    ["Crawler", "Operator", "Purpose", "Requests", ...(verified ? ["Verified", "Spoofed", "Unverifiable"] : []),
      "Bytes", "Paths", "Disallowed"],
    ...result.crawlers.map((crawler) => [
      crawler.id, crawler.operator, crawler.purpose.join(", "), String(crawler.requests),
      ...(verified ? ["verified", "spoofed", "unverifiable"].map((name) => String(crawler.verification[name].requests)) : []),
      crawler.bytes === null ? "—" : String(crawler.bytes), String(crawler.uniquePaths),
      crawler.robots ? `${crawler.robots.disallowed}/${crawler.robots.checked}` : "—",
    ]),
  ];
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  for (const row of rows) {
    console.log(row.map((cell, column) => cell.padEnd(widths[column])).join("  ").trimEnd());
  }

  const formatPaths = (paths) => paths.map(({ path, requests }) => `${safeText(path)} (${requests})`).join(", ");
  for (const crawler of result.crawlers) {
    console.log(`\n${crawler.id} | ${crawler.firstSeen} to ${crawler.lastSeen}`);
    console.log(`  Statuses  ${Object.entries(crawler.statuses).map(([code, count]) => `${code} (${count})`).join(", ")}`);
    const { unit, steps } = trend(crawler.days, result.period, 30);
    if (steps.length > 1) console.log(`  Per ${unit}  ${sparkline(steps)}  from ${steps[0].date}`);
    console.log(`  Top paths  ${formatPaths(crawler.topPaths)}`);
    if (crawler.robots?.disallowed) {
      if (crawler.verification) {
        console.log(`  Disallowed  ${Object.entries(crawler.verification)
          .map(([verdict, { disallowed }]) => `${verdict} (${disallowed})`).join(", ")}`);
      }
      console.log(`  Top offending paths  ${formatPaths(crawler.robots.topOffendingPaths)}`);
    }
    if (crawler.ips) console.log(`  IPs  ${crawler.ips.map(safeText).join(", ")}`);
  }
}

async function main() {
  let options;
  try {
    options = optionsFromArgs();
  } catch (error) {
    console.error(safeText(error.message));
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  if (!options) {
    console.log(usage);
    return;
  }

  const { files, filesFrom, robots, verify, dns, html, markdown, json, since, showIps } = options;
  if (filesFrom !== undefined) {
    try {
      for (const line of (await readFile(filesFrom, "utf8")).split(/\r?\n/)) if (line) files.push(line);
      if (!files.length) throw new Error("it lists no logs");
    } catch (error) {
      console.error(safeText(`Cannot read ${filesFrom}: ${error.message}`));
      process.exitCode = 1;
      return;
    }
  }
  const stats = { skipped: 0 };
  let allows;
  if (robots !== undefined) {
    try {
      allows = parseRobots(await readRobots(robots));
    } catch (error) {
      console.error(safeText(`Cannot read ${robots}: ${error.message}`));
      process.exitCode = 1;
      return;
    }
  }

  const report = createReport({ since, showIps, verify, allows });
  for (const file of files) {
    try {
      for await (const record of parseLog(file, stats)) report.add(record);
    } catch (error) {
      console.error(safeText(`Cannot read ${file}: ${error.message}`));
      process.exitCode = 1;
      return;
    }
  }
  const result = report.result(stats.skipped, verify ? await verifyClients(report.clients(), { dns }) : undefined);
  for (const [file, render] of [[html, renderHtml], [markdown, renderMarkdown]]) {
    if (file === undefined) continue;
    try {
      await writeFile(file, render(result));
    } catch (error) {
      console.error(safeText(`Cannot write ${file}: ${error.message}`));
      process.exitCode = 1;
      return;
    }
  }
  if (json) console.log(JSON.stringify(result, null, 2));
  else printTable(result);
}

await main();
