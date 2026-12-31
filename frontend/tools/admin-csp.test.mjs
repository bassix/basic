import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { it } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

import { adminPolicy } from './admin-csp.mjs';

it('derives the admin policy from the container script, frame-src none by default', () => {
  const policy = adminPolicy({ PATH: process.env.PATH });
  assert.match(policy, /frame-src 'none';/);
  assert.match(policy, /script-src 'self' 'nonce-\$request_id';/);
});

it('takes frame-src from CSP_FRAME_SRC and drops anything that is not an https origin', () => {
  const policy = adminPolicy({
    PATH: process.env.PATH,
    CSP_FRAME_SRC: 'https://player.example.org, http://bad.example',
  });
  assert.match(policy, /frame-src https:\/\/player\.example\.org;/);
});

it('the native admin e2e server starts and serves the policy with a nonce', async t => {
  const dir = fileURLToPath(new URL('../dist/admin/browser', import.meta.url));
  if (!existsSync(`${dir}/index.html`)) return t.skip('admin build missing');
  const port = 20000 + (process.pid % 20000);
  const child = spawn(
    process.execPath,
    [
      '--experimental-strip-types',
      fileURLToPath(new URL('../e2e/server/admin-static.ts', import.meta.url)),
    ],
    { env: { ...process.env, ADMIN_E2E_PORT: String(port) }, stdio: 'ignore' },
  );
  t.after(() => child.kill());
  let res;
  for (let i = 0; i < 50 && !res; i++) {
    try {
      res = await fetch(`http://127.0.0.1:${port}/admin/`);
    } catch {
      await new Promise(r => globalThis.setTimeout(r, 100));
    }
  }
  assert.ok(res, 'server did not start');
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /^default-src 'self'; script-src 'self' 'nonce-[0-9a-f]{32}';/);
  assert.match(csp, /frame-src 'none';/);
});
