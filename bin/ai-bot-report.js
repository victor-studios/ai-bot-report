#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { parseLog } from "../src/parse.js";
import { createReport } from "../src/report.js";
import { parseRobots } from "../src/robots.js";

const usage = "Usage: ai-bot-report <log...> [--robots file] [--json] [--since 7d] [--show-ips]";
const units = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

function optionsFromArgs() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      robots: { type: "string" },
      json: { type: "boolean" },
      since: { type: "string" },
      "show-ips": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return null;
  if (!positionals.length) throw new Error("Supply at least one access log.");
  let since;
  if (values.since !== undefined) {
    const duration = /^(\d+)([smhdw])$/.exec(values.since);
    const milliseconds = duration && Number(duration[1]) * units[duration[2]];
    if (!Number.isSafeInteger(milliseconds)) {
      throw new Error("--since needs a duration such as 7d, 24h, or 30m.");
    }
    since = Date.now() - milliseconds;
  }
  return { files: positionals, robots: values.robots, json: values.json, since, showIps: values["show-ips"] };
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

  const rows = [
    ["Crawler", "Operator", "Purpose", "Requests", "Bytes", "Paths", "Disallowed"],
    ...result.crawlers.map((crawler) => [
      crawler.id, crawler.operator, crawler.purpose.join(", "), String(crawler.requests),
      String(crawler.bytes), String(crawler.uniquePaths),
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
    console.log(`  Top paths  ${formatPaths(crawler.topPaths)}`);
    if (crawler.robots?.disallowed) {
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
    return;
  }
  if (!options) {
    console.log(usage);
    return;
  }

  const { files, robots, json, since, showIps } = options;
  const stats = { skipped: 0 };
  let allows;
  if (robots !== undefined) {
    try {
      allows = parseRobots(await readFile(robots, "utf8"));
    } catch (error) {
      console.error(safeText(`Cannot read ${robots}: ${error.message}`));
      process.exitCode = 1;
      return;
    }
  }

  const report = createReport({ since, showIps, allows });
  for (const file of files) {
    try {
      for await (const record of parseLog(file, stats)) report.add(record);
    } catch (error) {
      console.error(safeText(`Cannot read ${file}: ${error.message}`));
      process.exitCode = 1;
      return;
    }
  }
  const result = report.result(stats.skipped);
  if (json) console.log(JSON.stringify(result, null, 2));
  else printTable(result);
}

await main();
