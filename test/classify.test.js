import assert from "node:assert/strict";
import { test } from "node:test";
import { classify, classifyAll } from "../src/classify.js";

test("reports each named crawler once, case-insensitively", () => {
  const agent = "Mozilla/5.0 (compatible; gptbot/1.0; ClaudeBot/1.0; GPTBot/1.0)";
  const claims = classifyAll(agent).sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(claims, [
    { id: "claudebot", operator: "Anthropic", purpose: ["training"] },
    { id: "gptbot", operator: "OpenAI", purpose: ["training"] },
  ]);
  assert.deepEqual(classify("GPTBot"), claims[1]);
});

test("ignores unknown agents, partial matches, and robots-only tokens", () => {
  assert.deepEqual(classifyAll("UnknownBot/1.0 Not-GPTBot/1.0 Google-Extended"), []);
  assert.equal(classify(""), null);
});
