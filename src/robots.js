// Represent each escaped octet as one character outside ASCII. Decode escaped
// unreserved characters so, for example, %62 and b compare equal.
function normalize(value) {
  return value.replace(/%[\da-f]{2}|[^\x21-\x7e]/giu, (part) => {
    if (part.startsWith("%")) {
      const octet = Number.parseInt(part.slice(1), 16);
      const character = String.fromCharCode(octet);
      return /[A-Za-z0-9._~-]/.test(character) ? character : String.fromCharCode(256 + octet);
    }
    return Array.from(Buffer.from(part), (octet) => String.fromCharCode(256 + octet)).join("");
  });
}

function compileRule(pattern, allow) {
  const anchored = pattern.endsWith("$");
  // A rule may start with "*" (for example "*.pdf"); paths always start with "/".
  const raw = anchored ? pattern.slice(0, -1) : pattern;
  const normalized = normalize(raw.startsWith("*") ? `/${raw}` : raw);
  return { allow, length: normalized.length + Number(anchored), parts: normalized.split("*"), anchored };
}

function matches({ parts, anchored }, target) {
  if (!target.startsWith(parts[0])) return false;
  if (parts.length === 1) return !anchored || target.length === parts[0].length;

  const last = parts.at(-1);
  const end = anchored ? target.length - last.length : target.length;
  if (anchored && !target.endsWith(last)) return false;

  let cursor = parts[0].length;
  for (const part of parts.slice(1, anchored ? -1 : undefined)) {
    const index = target.indexOf(part, cursor);
    if (index === -1) return false;
    cursor = index + part.length;
  }
  return cursor <= end;
}

/**
 * Compile rules from a robots.txt file and return a check for a product token
 * and request path (including the query string, if present).
 * @param {string} text
 * @returns {(token: string, path: string) => boolean}
 */
export function parseRobots(text) {
  const groups = new Map();
  const rulesByToken = new Map();
  let agents = [];
  let hasRules = false;

  for (const line of text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/)) {
    const field = /^\s*([\w-]+)\s*:\s*(.*?)\s*$/.exec(line.split("#", 1)[0]);
    if (!field) continue;
    const name = field[1].toLowerCase();
    const value = field[2];
    if (name === "user-agent" && /^(?:\*|[A-Za-z_-]+)$/.test(value)) {
      if (hasRules) agents = [];
      hasRules = false;
      const token = value.toLowerCase();
      if (!groups.has(token)) groups.set(token, []);
      if (!agents.includes(token)) agents.push(token);
    } else if (agents.length && (name === "allow" || name === "disallow") && (value === "" || value.startsWith("/") || value.startsWith("*"))) {
      hasRules = true;
      if (value) {
        const rule = compileRule(value, name === "allow");
        for (const agent of agents) groups.get(agent).push(rule);
      }
    }
  }

  return (token, path) => {
    if (path === "/robots.txt") return true;
    const key = token.toLowerCase();
    if (!rulesByToken.has(key)) {
      const rules = groups.get(key) ?? groups.get("*") ?? [];
      rulesByToken.set(key, rules.sort((a, b) => b.length - a.length || Number(b.allow) - Number(a.allow)));
    }
    const target = normalize(path || "/");
    return rulesByToken.get(key).find((rule) => matches(rule, target))?.allow ?? true;
  };
}
