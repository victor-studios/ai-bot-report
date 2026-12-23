#!/usr/bin/env bash
# Runs the report for action.yml. The inputs arrive as environment variables.
set -euo pipefail

fail() { echo "::error::$1"; exit 1; }

# Prints 1 for true and nothing for false, in any letter case.
flag() {
  case "$(printf %s "$1" | tr '[:upper:]' '[:lower:]')" in
    true) echo 1 ;;
    false | "") ;;
    *) return 1 ;;
  esac
}

major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null) || fail "Node.js 20 or later is needed. Add actions/setup-node before this step."
[ "$major" -ge 20 ] || fail "Node.js 20 or later is needed. Add actions/setup-node before this step."
verify=$(flag "$VERIFY") || fail "verify must be true or false."
dns=$(flag "$DNS") || fail "dns must be true or false."
summary=$(flag "$SUMMARY") || fail "summary must be true or false."

out=$(mktemp -d "${RUNNER_TEMP:-/tmp}/ai-bot-report.XXXXXX")
: > "$out/found.txt"
while IFS= read -r line || [ -n "$line" ]; do
  line="${line#"${line%%[![:space:]]*}"}"
  line="${line%"${line##*[![:space:]]}"}"
  [ -n "$line" ] || continue
  if [ -f "$line" ]; then printf '%s\n' "$line" >> "$out/found.txt"; continue; fi
  case "$line" in *"**"*) fail "** is not supported in logs. Use one * for each folder." ;; esac
  found=0
  while IFS= read -r match; do
    if [ -f "$match" ]; then printf '%s\n' "$match"; found=1; fi
  done < <(compgen -G "$line" || true) >> "$out/found.txt"
  [ "$found" = 1 ] || { echo "No file: $line"; fail "An entry in logs matches no file."; }
done <<< "$LOGS"
[ -s "$out/found.txt" ] || fail "logs is empty."
# Read a file once when several entries match it.
awk '!seen[$0]++' "$out/found.txt" > "$out/files.txt"

args=(--json --markdown "$out/summary.md" --files-from "$out/files.txt")
[ -z "$ROBOTS" ] || args+=("--robots=$ROBOTS")
[ -z "$SINCE" ] || args+=("--since=$SINCE")
[ -z "$HTML" ] || args+=("--html=$HTML")
[ -z "$verify" ] || args+=(--verify)
[ -z "$dns" ] || args+=(--dns)

npm ci --prefix "$GITHUB_ACTION_PATH" --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error > "$out/npm.log" ||
  fail "Could not install the packages this action needs."
node "$GITHUB_ACTION_PATH/bin/ai-bot-report.js" "${args[@]}" > "$out/report.json"

[ -z "$summary" ] || cat "$out/summary.md" >> "$GITHUB_STEP_SUMMARY"
node -e '
  const { matched, spoofed = "", crawlers } = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
  console.log(`requests=${matched}\ncrawlers=${crawlers.length}\nspoofed=${spoofed}\njson=${process.argv[1]}`);
' "$out/report.json" >> "$GITHUB_OUTPUT"
