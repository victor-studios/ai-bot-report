#!/usr/bin/env bash
# Runs the report for action.yml. The inputs arrive as environment variables.
set -euo pipefail

fail() { echo "::error::$1"; exit 1; }

major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null) || fail "Node.js 20 or later is needed. Add actions/setup-node before this step."
[ "$major" -ge 20 ] || fail "Node.js 20 or later is needed. Add actions/setup-node before this step."

files=()
while IFS= read -r line || [ -n "$line" ]; do
  line="${line#"${line%%[![:space:]]*}"}"
  line="${line%"${line##*[![:space:]]}"}"
  [ -n "$line" ] || continue
  if [ -f "$line" ]; then files+=("$line"); continue; fi
  found=0
  while IFS= read -r match; do
    if [ -f "$match" ]; then files+=("$match"); found=1; fi
  done < <(compgen -G "$line" || true)
  [ "$found" = 1 ] || { echo "No file: $line"; fail "An entry in logs matches no file."; }
done <<< "$LOGS"
[ "${#files[@]}" -gt 0 ] || fail "logs is empty."

out=$(mktemp -d "${RUNNER_TEMP:-/tmp}/ai-bot-report.XXXXXX")
args=(--json --markdown "$out/summary.md")
[ -z "$ROBOTS" ] || args+=("--robots=$ROBOTS")
[ -z "$SINCE" ] || args+=("--since=$SINCE")
[ -z "$HTML" ] || args+=("--html=$HTML")
[ "$VERIFY" != true ] || args+=(--verify)
[ "$DNS" != true ] || args+=(--dns)

npm ci --prefix "$GITHUB_ACTION_PATH" --omit=dev --ignore-scripts --no-audit --no-fund --silent
node "$GITHUB_ACTION_PATH/bin/ai-bot-report.js" "${args[@]}" -- "${files[@]}" > "$out/report.json"

[ "$SUMMARY" != true ] || cat "$out/summary.md" >> "$GITHUB_STEP_SUMMARY"
node -e '
  const { matched, crawlers } = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
  const spoofed = crawlers.reduce((sum, { verification }) => sum + (verification?.spoofed.requests ?? 0), 0);
  const verify = process.env.VERIFY === "true" || process.env.DNS === "true";
  console.log(`requests=${matched}\ncrawlers=${crawlers.length}\nspoofed=${verify ? spoofed : ""}\njson=${process.argv[1]}`);
' "$out/report.json" >> "$GITHUB_OUTPUT"
