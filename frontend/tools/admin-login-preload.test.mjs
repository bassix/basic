import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';

import { NONCE, checkIndex } from './admin-index-check.mjs';
import { preloadLogin } from './admin-login-preload.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'admin-login-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const browser = join(dir, 'browser');
  mkdirSync(browser);
  const index = join(browser, 'index.html');
  const html = `<head><base href="/admin/"></head><bx-admin-root ngCspNonce="${NONCE}"/>`;
  writeFileSync(index, html);
  const link = path => ({ kind: 'import-statement', path });
  const outputs = {
    'main-A.js': { entryPoint: 'main.ts', imports: [link('shared.js')] },
    'shared.js': {},
    'chunk-B.js': {
      entryPoint: 'libs/core/contexts/accounts/admin/auth/admin-login.ts',
      imports: [
        link('shared.js'),
        link('form.js'),
        { ...link('external.js'), external: true },
        { kind: 'dynamic-import', path: 'other.js' },
      ],
    },
    'form.js': { imports: [link('field.js')] },
    'field.js': { imports: [link('form.js')] },
    'other.js': {},
  };
  for (const file of Object.keys(outputs)) writeFileSync(join(browser, file), '');
  const run = () => {
    writeFileSync(join(dir, 'browser-stats.json'), JSON.stringify({ outputs }));
    preloadLogin(dir);
  };
  return { browser, index, html, outputs, run };
}

it('preloads only additional static sign-in imports once under the admin base', t => {
  const { run, index } = fixture(t);
  run();
  run();
  const result = readFileSync(index, 'utf8');
  assert.deepEqual(checkIndex(result), []);
  assert.deepEqual(checkIndex(result.replace(` nonce="${NONCE}"`, '')).length, 1);
  const base = new URL('/admin/', 'https://example.test/admin/login');
  assert.deepEqual(
    Array.from(
      result.matchAll(/rel="modulepreload" href="([^"]+)"/g),
      m => new URL(m[1], base).pathname,
    ),
    ['/admin/chunk-B.js', '/admin/form.js', '/admin/field.js'],
  );
});

it('fails before writing if the sign-in entry or its emitted file is absent', t => {
  const { run, browser, outputs, index, html } = fixture(t);
  rmSync(join(browser, 'chunk-B.js'));
  assert.throws(run, /Missing admin sign-in file: chunk-B.js/);
  delete outputs['chunk-B.js'];
  assert.throws(run, /lazy sign-in chunk/);
  assert.equal(readFileSync(index, 'utf8'), html);
});

it('rejects paths outside the build and an incorrect admin base', t => {
  const { run, outputs, index, html } = fixture(t);
  outputs['form.js'].imports[0].path = '../outside.js';
  assert.throws(run, /Invalid or missing admin chunk/);
  writeFileSync(index, html.replace('/admin/', '/'));
  assert.throws(run, /base href/);
});
