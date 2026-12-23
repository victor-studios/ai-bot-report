import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

function runAction(inputs) {
  const temp = mkdtempSync(join(tmpdir(), "ai-bot-report-action-"));
  // The packages are already installed here, so npm does nothing.
  writeFileSync(join(temp, "npm"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(temp, "npm"), 0o755);
  for (const name of ["output", "summary"]) writeFileSync(join(temp, name), "");
  const { status, stdout, stderr } = spawnSync("bash", [join(root, "action.sh")], {
    cwd: root, encoding: "utf8",
    env: {
      LOGS: "", ROBOTS: "", VERIFY: "true", DNS: "false", SINCE: "", HTML: "", SUMMARY: "true", ...inputs,
      PATH: `${temp}:${process.env.PATH}`, GITHUB_ACTION_PATH: root, RUNNER_TEMP: temp,
      GITHUB_OUTPUT: join(temp, "output"), GITHUB_STEP_SUMMARY: join(temp, "summary"),
    },
  });
  const outputs = Object.fromEntries(readFileSync(join(temp, "output"), "utf8").trim().split("\n").map((line) => line.split(/=(.*)/s)));
  return { temp, status, stdout, stderr, outputs, summary: readFileSync(join(temp, "summary"), "utf8") };
}

test("the action reads paths and globs, and writes the summary and outputs", () => {
  const { status, stderr, outputs, summary } = runAction({
    LOGS: "  test/fixtures/combined.log\n\ntest/fixtures/c[ao]*y.log\n", ROBOTS: "test/fixtures/robots.txt",
  });
  assert.equal(status, 0, stderr);
  const report = JSON.parse(readFileSync(outputs.json, "utf8"));
  assert.equal(outputs.requests, String(report.matched));
  assert.equal(outputs.crawlers, String(report.crawlers.length));
  assert.ok(Number(outputs.spoofed) > 0);
  assert.match(summary, /## AI crawler report/);
  assert.match(summary, /Spoofed/);
  assert.doesNotMatch(summary, /192\.0\.2|\/private/);
});

test("the action treats inputs as text, not as commands or options", () => {
  const first = runAction({ LOGS: "$(touch pwned); --help" });
  assert.equal(first.status, 1);
  assert.match(first.stdout, /::error::/);
  const second = runAction({ LOGS: "test/fixtures/combined.log", ROBOTS: "--json" });
  assert.equal(second.status, 1);
  assert.match(second.stderr, /Cannot read --json/);
});

test("the action can skip the summary and the checks", () => {
  const { status, outputs, summary } = runAction({ LOGS: "test/fixtures/combined.log", VERIFY: "false", SUMMARY: "false" });
  assert.equal(status, 0);
  assert.equal(outputs.spoofed, "");
  assert.equal(summary, "");
});

test("the action fails when there is no log", () => {
  for (const LOGS of ["", "\n  \n", "missing/*.log", "test/fixtures"]) assert.equal(runAction({ LOGS }).status, 1);
});
