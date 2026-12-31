// Redaction of a log message before it leaves the server (issue #46, R-51-17). The journal redacts secrets when it
// writes (bin/lib/journal.sh); the MCR is an internal tool and does not filter messages for their content (decision of
// the stakeholder). This layer replaces absolute host paths and redacts private key blocks, Authorization headers and
// known token formats, within a size and time budget.
import { realpathSync } from "node:fs";

// redactKeyBlocks replaces private key blocks up to their end marker, or to the end of the text without one.
export function redactKeyBlocks(text) {
  const begin = /-----BEGIN [A-Z ]*PRIVATE KEY-----/g;
  let result = "";
  let at = 0;
  let match;
  while ((match = begin.exec(text))) {
    const endMarker = /-----END [A-Z ]*PRIVATE KEY-----/g;
    endMarker.lastIndex = begin.lastIndex;
    const end = endMarker.exec(text);
    result += `${text.slice(at, match.index)}[REDACTED PRIVATE KEY]`;
    at = end ? endMarker.lastIndex : text.length;
    if (!end) break;
    begin.lastIndex = at;
  }
  return result + text.slice(at);
}

// Budgets: above them the message is withheld instead of being processed.
export const MAX_REDACT_BYTES = 256 * 1024;
export const MAX_REDACT_MS = 100;

const RULES = [
  [/([Aa]uthorization: *(?:token|Bearer|Basic) +)[A-Za-z0-9._~+/=-]{8,}/g, "$1[REDACTED]"],
  [/(:\/\/[^/\s:@]+:)[^@\s/]{3,}@/g, "$1[REDACTED]@"],
  [/(sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})/g, "[REDACTED]"],
];

// Absolute host paths below the usual file system roots keep only their last segment. URL paths (after `://`), API
// paths such as /api/log and the placeholders <project> and ~ are left alone.
// A local file URL names a host path as well: `file:///opt/x/y.json` keeps only `file://…/y.json`.
const FILE_URL = /\bfile:\/\/(?:localhost)?\/[^\s`'")\]<>]*/gi;
const HOST_PATH = /(?<![\w.~<>:/-])\/(?:Users|home|private|var|tmp|opt|etc|usr|srv|root|Volumes|mnt|Library|System|nix|run|data|builds?|workspace)(?:\/[^\s`'")\]<>]*)?/g;

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// createRedactor binds the paths that become placeholders: the project root becomes `<project>`, the home directory
// `~`; any other absolute host path keeps only its last segment. The returned function gives { text, withheld }:
// withheld names the reason when the message must not be shown at all (fail-closed), then text is empty.
export function createRedactor({ root, home }) {
  const paths = [
    [root, "<project>"],
    [home, "~"],
  ]
    .filter(([path]) => typeof path === "string" && path.length > 1)
    .sort((a, b) => b[0].length - a[0].length)
    .map(([path, label]) => [new RegExp(`${escape(path.replace(/\/+$/, ""))}(?=/|\\b|$)`, "g"), label]);
  return function redact(input, { clock = () => performance.now() } = {}) {
    const text = String(input);
    const withheld = (reason) => ({ text: "", withheld: reason });
    if (Buffer.byteLength(text) > MAX_REDACT_BYTES) return withheld("message above the redaction budget of 256 KiB");
    const started = clock();
    let result = redactKeyBlocks(text);
    for (const [pattern, replacement] of RULES) result = result.replace(pattern, replacement);
    for (const [pattern, label] of paths) result = result.replace(pattern, label);
    result = result.replace(FILE_URL, (match) => `file://…/${match.split("/").filter(Boolean).at(-1)}`);
    result = result.replace(HOST_PATH, (match) => `…/${match.split("/").filter(Boolean).at(-1)}`);
    if (clock() - started > MAX_REDACT_MS) return withheld("redaction took longer than its budget of 100 ms");
    return { text: result, withheld: null };
  };
}
// Resolve on use: a checkout may appear later, or a symlink may point to a new checkout after reinitialization.
export function createObservedRedactor({ root, home }) {
  let currentRoot = root;
  let redact = createRedactor({ root, home });
  return (input, options) => {
    try {
      const resolved = realpathSync(root);
      if (resolved !== currentRoot) {
        currentRoot = resolved;
        redact = createRedactor({ root: resolved, home });
      }
    } catch {
      // Keep the last known root during source loss, so retained messages still redact canonical project paths.
    }
    return redact(input, options);
  };
}
