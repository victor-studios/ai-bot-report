# ai-bot-report

[![CI](https://github.com/victor-studios/ai-bot-report/actions/workflows/ci.yml/badge.svg)](https://github.com/victor-studios/ai-bot-report/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@victor-studios/ai-bot-report)](https://www.npmjs.com/package/@victor-studios/ai-bot-report)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

See which AI crawlers visit your site, which of them are fake, and whether they obey your robots.txt. It reads your access logs on your own computer and uploads nothing.

Anyone can send `User-Agent: GPTBot`. With `--verify`, each address is checked against the ranges the operator publishes, so a scraper using GPTBot's name is not counted as OpenAI ignoring your robots.txt. Crawler names, purposes and address ranges come from [@victor-studios/ai-crawlers](https://github.com/victor-studios/ai-crawlers), which cites each operator's documentation.

## Install and run

Requires Node.js 20 or later.

```sh
npx @victor-studios/ai-bot-report access.log --verify --robots https://example.com/robots.txt --html report.html
```

Or install the command globally.

```sh
npm install -g @victor-studios/ai-bot-report
ai-bot-report access.log access.log.1.gz --robots robots.txt --since 7d
```

These formats are detected per line:

- Apache and nginx combined and common logs, also with a site name in front (`vhost_combined`) or extra fields after the User-Agent, as in the configuration file of the nginx packages
- Caddy JSON access logs
- Amazon CloudFront standard logs
- AWS Application Load Balancer and Classic Load Balancer access logs
- IIS logs and other W3C extended logs with a `#Fields:` line that names the columns
- Cloudflare Logpush HTTP requests as NDJSON, with the fields `ClientIP`, `ClientRequestMethod`, `ClientRequestURI`, `ClientRequestUserAgent`, `EdgeResponseBytes`, `EdgeResponseStatus` and `EdgeStartTimestamp`
- Vercel log drains as NDJSON. Entries that share a request id count once. Vercel does not log response sizes, so bytes are shown as a dash.

Files ending in `.gz` are decompressed as they are read. The report counts malformed lines as skipped. Header lines that start with `#` are not counted. Common logs have no User-Agent field, so their lines count as parsed and cannot be attributed.

| Option | What it does |
| --- | --- |
| `--files-from file` | Read more log paths from a file, one per line. Use it when there are too many for one command. |
| `--robots file\|url` | Check requests against a robots.txt file or URL. Use the rules for the site and period covered by the logs. |
| `--verify` | Check each client address against the operator's published ranges and count requests as verified, spoofed or unverifiable. |
| `--dns` | Also use reverse DNS for operators that document it. Turns on `--verify` and sends DNS queries for the addresses. |
| `--html file` | Also write the report as one HTML page with no scripts or external files. |
| `--markdown file` | Also write a short Markdown summary. It holds totals only, no addresses or paths. |
| `--json` | Print the aggregate as JSON. |
| `--since 7d` | Count crawler requests since the given duration before now. Units are `s`, `m`, `h`, `d`, and `w`. |
| `--show-ips` | Include each crawler's distinct logged client IP addresses. |

The report includes requests, bytes, unique paths, the ten most requested paths, status-code counts, and first and last seen times in UTC. A request that names several crawlers counts once in **Matched** and once for each named crawler. **Parsed** and **Skipped** cover all input lines, even with `--since`, except repeated Vercel entries for one request. Requests dated more than a day in the future are left out. Robots matching uses the full request path and query against the crawler's documented product token. The disallowed column shows disallowed requests out of checked requests. A dash or JSON `null` means the check was unavailable. Top paths group requests by path without query strings.

When the logs cover more than one day, each crawler also gets a trend. It counts requests per UTC day, or per week and longer steps for long periods. The first and last steps can be incomplete, because logs rarely start and end at midnight.

## Verification

| Verdict | Meaning |
| --- | --- |
| Verified | The address is in a range the operator publishes, or passed forward-confirmed reverse DNS. |
| Spoofed | The operator publishes a way to check, and the address failed it. |
| Unverifiable | The operator publishes nothing to check against, or only a reverse DNS rule and `--dns` is off, or the log has no usable address. |

Three things can make a real crawler look spoofed:

- **A proxy or CDN in front of your server.** If the log holds the proxy's address instead of the client's, every crawler fails. Configure the server to log the real client address first.
- **Old logs or old data.** Ranges are the latest snapshots in the installed version of ai-crawlers, not those in force when the request was made.
- **Failed DNS lookups.** With `--dns`, a lookup that fails or times out counts as a failed check. Use it with a working connection.

If one User-Agent names several crawlers, the verdict covers the whole request.

## Example

Run this from a checkout with the dependency installed.

```sh
node bin/ai-bot-report.js test/fixtures/combined.log test/fixtures/common.log test/fixtures/caddy.log --robots test/fixtures/robots.txt --verify
```

```text
Parsed 6 | Skipped 1 | Matched 4
Crawler    Operator   Purpose   Requests  Verified  Spoofed  Unverifiable  Bytes  Paths  Disallowed
gptbot     OpenAI     training  3         0         3        0             145    2      1/3
claudebot  Anthropic  training  2         0         2        0             520    2      0/2

gptbot | 2026-12-20T10:00:00.000Z to 2026-12-20T10:02:00.000Z
  Statuses  200 (1), 304 (1), 403 (1)
  Top paths  /about (2), /private (1)
  Disallowed  verified (0), spoofed (1), unverifiable (0)
  Top offending paths  /private (1)

claudebot | 2026-12-20T10:01:00.000Z to 2026-12-20T10:05:00.125Z
  Statuses  200 (2)
  Top paths  /about (1), /private/public (1)
```

The test logs use documentation addresses, so every request that names a crawler is spoofed.

## GitHub Action

The action runs the same report on log files that an earlier step fetched, and writes a table to the job summary. This example is for Cloudflare Logpush files in an S3-compatible bucket, organised in daily folders such as `20261224/`. It downloads the last eight folders and reports on the last seven days.

```yaml
name: AI crawler report
on:
  schedule:
    - cron: "0 6 * * 1"
  workflow_dispatch:
permissions:
  contents: read
jobs:
  report:
    runs-on: ubuntu-latest
    steps:
      - run: |
          for days in 0 1 2 3 4 5 6 7; do
            folder=$(date -u -d "$days days ago" +%Y%m%d)
            aws s3 cp "s3://$BUCKET/$folder/" "logs/$folder/" --recursive --only-show-errors
          done
        env:
          BUCKET: ${{ vars.LOG_BUCKET }}
          AWS_ACCESS_KEY_ID: ${{ secrets.AWS_ACCESS_KEY_ID }}
          AWS_SECRET_ACCESS_KEY: ${{ secrets.AWS_SECRET_ACCESS_KEY }}
          AWS_DEFAULT_REGION: ${{ vars.AWS_REGION }}
      - uses: victor-studios/ai-bot-report@v0.3.0
        with:
          logs: logs/*/*.log.gz
          robots: https://example.com/robots.txt
          since: 7d
```

| Input | What it does |
| --- | --- |
| `logs` | Required. One path or glob per line. `*` does not match across folders, and `**` is not supported. |
| `robots`, `since`, `html` | The same as the options above. |
| `verify` | On by default. Set `false` to turn it off. |
| `dns` | Set `true` to turn on `--dns`. |
| `summary` | Set `false` to leave the job summary empty. |

The outputs are `requests`, `crawlers`, `spoofed` and `json`, the path of the full report.

Job summaries and artifacts of a public repository are public. The summary holds totals only. The HTML and JSON reports contain requested paths, so think before you upload them as artifacts.

## Privacy

The command reads local files and uploads nothing. It uses the network only if you pass a robots.txt URL or `--dns`. `--verify` alone works offline. In the GitHub Action, the logs stay on the runner. Client IP fields are omitted from every output unless you pass `--show-ips`. Reported paths retain the text from the log, with query strings removed.

## Related

[verify-ai-bot](https://github.com/victor-studios/verify-ai-bot) (the same checks as middleware, to block spoofed crawlers); [ai-crawlers](https://github.com/victor-studios/ai-crawlers) (the dataset behind both).

## License

[MIT](LICENSE).
