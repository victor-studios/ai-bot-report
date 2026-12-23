import { trend } from "./trend.js";

const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const number = new Intl.NumberFormat("en-US");

/** Escape text from the log. Control characters are shown as \xNN, not passed through. */
function text(value) {
  return String(value)
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, (character) =>
      `\\x${character.charCodeAt(0).toString(16).padStart(2, "0")}`)
    .replace(/[&<>"']/g, (character) => entities[character]);
}

const count = (value) => value === null ? "–" : number.format(value);

function table(headings, rows, className = "") {
  const cells = (row, tag) => row.map((cell, index) =>
    `<${tag}${typeof cell === "object" && cell?.numeric ? ' class="n"' : ""}${tag === "th" ? ' scope="col"' : index ? "" : ' class="k"'}>${
      typeof cell === "object" ? cell.html : text(cell)}</${tag}>`).join("");
  return `<div class="scroll"><table${className && ` class="${className}"`}><thead><tr>${cells(headings, "th")}</tr></thead><tbody>${
    rows.map((row) => `<tr>${cells(row, "td")}</tr>`).join("")}</tbody></table></div>`;
}

const numeric = (value) => ({ numeric: true, html: count(value) });
const right = (heading) => ({ numeric: true, html: text(heading) });

function pathTable(title, paths) {
  if (!paths.length) return "";
  return `<h3>${text(title)}</h3>${table(["Path", right("Requests")],
    paths.map(({ path, requests }) => [{ html: `<code>${text(path)}</code>` }, numeric(requests)]))}`;
}

function chart(days, period) {
  const { unit, steps } = trend(days, period);
  if (steps.length < 2) return "";
  const highest = Math.max(...steps.map(({ requests }) => requests));
  const bars = steps.map(({ date, requests }, index) => {
    // At least 1, so that a single request stays visible next to a busy day.
    const height = Math.max(1, Math.round(requests / highest * 600) / 10);
    return `<g><title>${text(date)}: ${count(requests)}</title><rect class="hit" x="${index * 10}" width="10" height="60"/>${
      requests ? `<rect x="${index * 10 + 1}" y="${60 - height}" width="8" height="${height}"/>` : ""}</g>`;
  }).join("");
  const range = `${text(steps[0].date)} to ${text(period.to.split("T")[0])}, highest ${count(highest)}`;
  return `<h3>Requests per ${unit}</h3><svg viewBox="0 0 ${steps.length * 10} 60" preserveAspectRatio="none" role="img" aria-label="Requests per ${unit}, ${range}">${
    bars}</svg><p class="muted">${range}</p>`;
}

function crawlerSection(crawler, period) {
  const { verification, robots, ips } = crawler;
  const facts = [
    `${crawler.firstSeen.slice(0, 16).replace("T", " ")} to ${crawler.lastSeen.slice(0, 16).replace("T", " ")} UTC`,
    `Status codes: ${Object.entries(crawler.statuses).map(([code, total]) => `${code} (${count(total)})`).join(", ")}`,
  ];
  return `<section id="${text(crawler.id)}"><h2>${text(crawler.id)}</h2><p class="muted">${facts.map(text).join("<br>")}</p>${chart(crawler.days, period)}${
    verification ? `<h3>Who really sent these requests</h3>${table(["Check", right("Requests"), right("Disallowed by robots.txt")],
      Object.entries(verification).map(([verdict, total]) =>
        [{ html: `<span class="${verdict}">${verdict}</span>` }, numeric(total.requests), numeric(total.disallowed)]))}` : ""
  }${pathTable("Top paths", crawler.topPaths)}${
    robots ? pathTable("Top paths disallowed by robots.txt", robots.topOffendingPaths) : ""}${
    ips ? `<h3>IP addresses</h3><p><code>${ips.map(text).join("</code> <code>")}</code></p>` : ""}</section>`;
}

const style = `:root{color-scheme:light dark;--line:#8884;--muted:#666;--good:#0a6b3d;--bad:#b3261e}
@media (prefers-color-scheme:dark){:root{--muted:#aaa;--good:#6fd6a0;--bad:#ff8a80}}
body{font:16px/1.5 system-ui,sans-serif;max-width:60rem;margin:0 auto;padding:2rem 1rem}
h1{line-height:1.2;margin:0}h2{margin:0}section{border-top:1px solid var(--line);margin-top:2.5rem;padding-top:1.5rem}
h3{font-size:1rem;margin:1.5rem 0 .5rem}.muted{color:var(--muted)}.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:.4rem .75rem .4rem 0;border-bottom:1px solid var(--line);vertical-align:top}
.n{text-align:right;font-variant-numeric:tabular-nums}code{font-size:.9em;overflow-wrap:anywhere}
.verified{color:var(--good)}.spoofed{color:var(--bad)}
svg{display:block;width:100%;height:4rem;fill:#4a7fd6;border-bottom:1px solid var(--line)}svg+p{margin:.25rem 0}.hit{fill:transparent}g:hover .hit{fill:var(--line)}`;

/**
 * Render the aggregate as one self-contained page: no scripts, no external files.
 * @param {ReturnType<ReturnType<typeof import("./report.js").createReport>["result"]>} result
 */
export function renderHtml(result) {
  const { parsed, skipped, inPeriod, matched, period, crawlers } = result;
  const verified = crawlers.some((crawler) => crawler.verification);
  const checked = crawlers.some((crawler) => crawler.robots);
  const headings = ["Crawler", "Operator", "Purpose", right("Requests"),
    ...(verified ? [right("Verified"), right("Spoofed"), right("Unverifiable")] : []),
    ...(checked ? [right("Disallowed")] : []), right("Bytes")];
  const rows = crawlers.map((crawler) => [
    { html: `<a href="#${text(crawler.id)}">${text(crawler.id)}</a>` }, crawler.operator, crawler.purpose.join(", "),
    numeric(crawler.requests),
    ...(verified ? ["verified", "spoofed", "unverifiable"].map((name) => numeric(crawler.verification[name].requests)) : []),
    ...(checked ? [numeric(crawler.robots && crawler.robots.disallowed)] : []),
    numeric(crawler.bytes),
  ]);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>AI crawler report</title><style>${style}</style></head><body>
<h1>AI crawler report</h1>
<p>${count(matched)} of ${count(inPeriod)} requests named a known crawler.${
    inPeriod < parsed ? ` ${count(parsed - inPeriod)} requests outside the period were left out.` : ""} ${count(skipped)} log lines were skipped.</p>
<p class="muted">${verified
    ? "Verified means the address belongs to the operator. Spoofed means it failed the operator's published check. If your log records a proxy's address instead of the visitor's, or a DNS lookup failed, real crawlers can look spoofed too."
    : "Crawlers are named by the User-Agent header, which anyone can set. Run with --verify to check the addresses."}</p>
${crawlers.length ? table(headings, rows) + crawlers.map((crawler) => crawlerSection(crawler, period)).join("") : "<p>No crawler visits matched.</p>"}
<footer class="muted"><section>Made with <a href="https://github.com/victor-studios/ai-bot-report">ai-bot-report</a>.</section></footer>
</body></html>
`;
}
