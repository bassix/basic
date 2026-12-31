import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { tempBase } from './temp-base.mjs';

test('a large PR event exempts only the named handbook chapter', t => {
  const root = mkdtempSync(join(tempBase(), 'handbook-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'docs/handbook'), { recursive: true });
  for (const chapter of ['blog', 'pages'])
    writeFileSync(join(root, 'docs/handbook', chapter + '.md'), '');
  const event = join(root, 'event.json');
  const body = 'x'.repeat(520000) + '\nHandbook-no-translation: docs/handbook/blog.md';
  writeFileSync(event, JSON.stringify({ pull_request: { body } }));
  const check = input =>
    spawnSync(process.execPath, [join(import.meta.dirname, 'handbook-changes.mjs')], {
      cwd: root,
      env: { GITHUB_EVENT_PATH: event },
      input,
      encoding: 'utf8',
    });
  const blog = 'docs/handbook/blog.md\0';
  const exempt = check(blog);
  assert.equal(exempt.status, 0, exempt.stderr);
  const other = check(blog + 'docs/handbook/pages.md\0');
  assert.equal(other.status, 1);
  assert.match(other.stderr, /de\/pages\.md/u);
  assert.doesNotMatch(other.stderr, /de\/blog\.md/u);

  writeFileSync(event, 'invalid-event-canary');
  const invalid = check(blog);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Cannot read the handbook exceptions/u);
  assert.doesNotMatch(invalid.stderr, /invalid-event-canary/u);
});
