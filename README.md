# ai-bot-report

[![CI](https://github.com/victor-studios/ai-bot-report/actions/workflows/ci.yml/badge.svg)](https://github.com/victor-studios/ai-bot-report/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@victor-studios/ai-bot-report)](https://www.npmjs.com/package/@victor-studios/ai-bot-report)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

See which crawlers appear in your access logs and which requests hit paths your robots.txt disallows. Crawler names and purposes come from [@victor-studios/ai-crawlers](https://github.com/victor-studios/ai-crawlers), which cites each operator's documentation. Visits are attributed by the User-Agent header, which anyone can set.

## Install and run

Requires Node.js 20 or later.

```sh
npx @victor-studios/ai-bot-report access.log
```

Or install the command globally.

```sh
npm install -g @victor-studios/ai-bot-report
ai-bot-report access.log access.log.1.gz --robots robots.txt --since 7d
```

Apache and nginx combined and common logs and Caddy JSON access logs are detected per line. Files ending in `.gz` are decompressed as they are read. The report counts malformed lines as skipped. Common logs have no User-Agent field, so their lines count as parsed and cannot be attributed.

| Option | What it does |
| --- | --- |
| `--robots file` | Check requests against the supplied local robots.txt file. Use the rules for the site and period covered by the logs. |
| `--json` | Print the aggregate as JSON. |
| `--since 7d` | Count crawler requests since the given duration before now. Units are `s`, `m`, `h`, `d`, and `w`. |
| `--show-ips` | Include each crawler's distinct logged client IP addresses. |

The report includes requests, bytes, unique paths, the ten most requested paths, status-code counts, and first and last seen times in UTC. A request that names several crawlers counts once in **Matched** and once for each named crawler. **Parsed** and **Skipped** cover all input lines, even with `--since`. Robots matching uses the full request path and query against the crawler's documented product token. The disallowed column shows disallowed requests out of checked requests. A dash or JSON `null` means the check was unavailable. Top paths group requests by path without query strings.

## Example

Run this from a checkout with the dependency installed.

```sh
node bin/ai-bot-report.js test/fixtures/combined.log test/fixtures/common.log test/fixtures/caddy.log --robots test/fixtures/robots.txt
```

```text
Parsed 6 | Skipped 1 | Matched 4
Crawler    Operator   Purpose   Requests  Bytes  Paths  Disallowed
gptbot     OpenAI     training  3         145    2      1/3
claudebot  Anthropic  training  2         520    2      0/2

gptbot | 2026-12-20T10:00:00.000Z to 2026-12-20T10:02:00.000Z
  Statuses  200 (1), 304 (1), 403 (1)
  Top paths  /about (2), /private (1)
  Top offending paths  /private (1)

claudebot | 2026-12-20T10:01:00.000Z to 2026-12-20T10:05:00.125Z
  Statuses  200 (2)
  Top paths  /about (1), /private/public (1)
```

## Privacy

The command reads local files and uploads nothing. Client IP fields are omitted unless you pass `--show-ips`. Reported paths retain the text from the log, with query strings removed.

## Roadmap

- IP and reverse-DNS verification via [@victor-studios/verify-ai-bot](https://github.com/victor-studios/verify-ai-bot)
- Fetch robots.txt by URL
- HTML reports
- Vercel and Cloudflare log formats
- GitHub Action

## License

[MIT](LICENSE).
