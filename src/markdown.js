import { sparkline, trend } from "./trend.js";

const number = new Intl.NumberFormat("en-US");
const count = (value) => value === null ? "–" : number.format(value);

/**
 * Render a short summary for a GitHub job summary, which is public in a public repository.
 * It holds totals and names from the dataset only: no addresses, paths or other text from the log.
 * @param {ReturnType<ReturnType<typeof import("./report.js").createReport>["result"]>} result
 */
export function renderMarkdown(result) {
  const { parsed, skipped, inPeriod, matched, period, crawlers } = result;
  const verified = crawlers.some((crawler) => crawler.verification);
  const checked = crawlers.some((crawler) => crawler.robots);
  const lines = ["## AI crawler report", "",
    `${count(matched)} of ${count(inPeriod)} requests named a known crawler.${
      inPeriod < parsed ? ` ${count(parsed - inPeriod)} requests outside the period were left out.` : ""} ${count(skipped)} log lines were skipped.`, ""];
  if (!crawlers.length) return [...lines, "No crawler visits matched.", ""].join("\n");

  const trends = crawlers.map(({ days }) => trend(days, period, 30));
  const showTrend = trends[0].steps.length > 1;
  const headings = ["Crawler", "Operator", "Purpose", "Requests", ...(verified ? ["Verified", "Spoofed", "Unverifiable"] : []),
    ...(checked ? ["Disallowed"] : []), ...(showTrend ? [`Per ${trends[0].unit}`] : [])];
  const row = (cells) => `| ${cells.join(" | ")} |`;
  lines.push(row(headings), row(headings.map((_, index) => index < 3 || (showTrend && index === headings.length - 1) ? "---" : "---:")));
  crawlers.forEach((crawler, index) => lines.push(row([
    crawler.id, crawler.operator, crawler.purpose.join(", "), count(crawler.requests),
    ...(verified ? ["verified", "spoofed", "unverifiable"].map((name) => count(crawler.verification[name].requests)) : []),
    ...(checked ? [count(crawler.robots && crawler.robots.disallowed)] : []),
    ...(showTrend ? [sparkline(trends[index].steps)] : []),
  ])));
  lines.push("", verified
    ? "Spoofed means the address failed the operator's published check. A log that records a proxy's address makes real crawlers look spoofed."
    : "Crawlers are named by the User-Agent header, which anyone can set.", "");
  return lines.join("\n");
}
