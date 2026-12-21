import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRobots } from "../src/robots.js";

test("merges matching groups, uses exact case-insensitive tokens, and falls back to *", () => {
  const allows = parseRobots(`
Disallow: /ignored
User-agent: Foobot
Sitemap: https://example.com/sitemap.xml
User-agent: Barbot
Disallow: /example/page.html
User-agent: FOOBOT
Disallow: /example/disallowed.gif
User-agent: *
Disallow: /
User-agent: Emptybot
Disallow:
`);
  assert.equal(allows("foobot", "/example/page.html"), false);
  assert.equal(allows("fOOBOt", "/example/disallowed.gif"), false);
  assert.equal(allows("Barbot", "/example/disallowed.gif"), true);
  assert.equal(allows("foobot", "/ignored"), true);
  assert.equal(allows("foobot-extra", "/example/page.html"), false);
  assert.equal(allows("emptybot", "/example/page.html"), true);
  assert.equal(allows("Other", "/robots.txt"), true);
  assert.equal(parseRobots("User-agent: Foobot\nDisallow: /")("Other", "/"), true);
});

test("uses the longest matching rule and allows ties", () => {
  const allows = parseRobots(`
User-agent: *
Disallow: /example/
Allow: /example/page.html
Disallow: /example/page.html
Disallow: /example/page.html/private
`);
  assert.equal(allows("Foobot", "/example/other.html"), false);
  assert.equal(allows("Foobot", "/example/page.html"), true);
  assert.equal(allows("Foobot", "/example/page.html/private"), false);
  assert.equal(allows("Foobot", "/Example/page.html/private"), true);
});

test("matches wildcards and end anchors, including query strings", () => {
  const allows = parseRobots(`
User-agent: *
Disallow: /*.gif$
Disallow: /example/*/private*end$
Disallow: /foo/bar?baz=quz
`);
  for (const path of ["/example/disallowed.gif", "/example/x/private/y/end", "/foo/bar?baz=quz"]) {
    assert.equal(allows("Foobot", path), false, path);
  }
  for (const path of ["/example/disallowed.gif?download=1", "/example/x/private/y/ending", "/foo/bar?baz=qux"]) {
    assert.equal(allows("Foobot", path), true, path);
  }
});

test("compares the URI octets in RFC 9309 section 2.2.2 examples", () => {
  const allows = parseRobots(`
User-agent: *
Disallow: /foo/bar/baz$
Disallow: /foo/bar/%E3%83%84
Disallow: /foo/bar/%2F
Disallow: /foo/bar?baz=https://foo.bar
`);
  for (const path of [
    "/foo/bar/%62%61%7A", "/foo/bar/ツ", "/foo/bar/%e3%83%84",
    "/foo/bar/%2f", "/foo/bar?baz=https://foo.bar",
  ]) {
    assert.equal(allows("Foobot", path), false, path);
  }
  assert.equal(allows("Foobot", "/foo/bar//"), true);
  assert.equal(allows("Foobot", "/foo/bar?baz=https%3A%2F%2Ffoo.bar"), true);
});

test("rules that start with a wildcard match any path", () => {
  const allows = parseRobots("User-agent: *\nDisallow: *.pdf$\n");
  assert.equal(allows("GPTBot", "/files/report.pdf"), false);
  assert.equal(allows("GPTBot", "/report.pdf.html"), true);
});
