# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [0.3.0] - 2027-01-02

### Added

- Reads Amazon CloudFront standard logs, AWS Application and Classic Load Balancer logs, and IIS and other W3C extended logs.

### Fixed

- Combined logs with extra fields after the User-Agent were skipped. The configuration file of the nginx packages writes such logs, so reports for those servers were empty.
- Apache `vhost_combined` logs, user names with a space and requests with a space in the path were skipped.

## [0.2.0] - 2026-12-24

### Added

- Trend for each crawler: a chart in the HTML report, a small bar line in the terminal, and `days` and `period` in the JSON.
- `--markdown file`: a short summary without addresses or paths.
- `--files-from file`: reads log paths from a file.
- `spoofed` in the JSON: all spoofed requests, each counted once.
- A GitHub Action that runs the report on your logs and writes the job summary.

### Changed

- Requests dated more than a day in the future are left out.

## [0.1.0] - 2026-12-23

First release.

### Added

- Reads Apache, nginx, Caddy, Cloudflare Logpush and Vercel log drain files, plain or gzipped.
- Requests, bytes, paths, status codes and first and last visit for each AI crawler.
- `--robots`: checks requests against a robots.txt file or URL, following RFC 9309.
- `--verify` and `--dns`: tell an operator's own requests from spoofed ones, and count disallowed requests separately for each.
- `--html`: one self-contained page. `--json`: the same data for scripts.
