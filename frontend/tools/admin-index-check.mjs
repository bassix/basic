// Admin index check (R-95-33): the built `index.html` of the admin works under the nginx content security policy
// without 'unsafe-inline' (docker/nginx/admin-index.inc). Every inline or external <script> and <style> carries the
// nonce placeholder that nginx replaces per request, the root element names it for Angular (`ngCspNonce`), no inline
// event handler or `javascript:` URL is left (a nonce cannot allow those), and the base is /admin/.
// Run: `node tools/admin-index-check.mjs dist/admin/browser/index.html`; no dependencies.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const NONCE = '__CSP_NONCE__';

/** Problems of an index.html (strings without file content); empty when it passes. */
export function checkIndex(html) {
  const problems = [];

  if (!/<base href="\/admin\/"\s*\/?>/.test(html)) {
    problems.push('base href is not /admin/');
  }

  if (!new RegExp(`ngCspNonce="${NONCE}"`, 'i').test(html)) {
    problems.push(`the root element has no ngCspNonce="${NONCE}"`);
  }

  for (const tag of html.match(/<(?:script|style)\b[^>]*>/gi) ?? []) {
    if (!tag.includes(`nonce="${NONCE}"`)) {
      problems.push(`without nonce: ${tag.slice(0, 80)}`);
    }
  }

  for (const tag of html.match(/<link\b[^>]*rel="(?:stylesheet|modulepreload)"[^>]*>/gi) ?? []) {
    if (!tag.includes(`nonce="${NONCE}"`)) {
      problems.push(`without nonce: ${tag.slice(0, 80)}`);
    }
  }

  if (/<[^>]+\son[a-z]+\s*=/i.test(html)) {
    problems.push('an inline event handler (on...=) needs unsafe-inline');
  }

  if (/javascript:/i.test(html)) {
    problems.push('a javascript: URL needs unsafe-inline');
  }

  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  const problems = file
    ? checkIndex(readFileSync(file, 'utf8'))
    : ['usage: admin-index-check.mjs <index.html>'];

  for (const problem of problems) {
    process.stderr.write(`${problem}\n`);
  }

  process.stdout.write(`admin index: ${problems.length === 0 ? 'ok' : 'failed'}\n`);
  process.exit(problems.length > 0 ? 1 : 0);
}
