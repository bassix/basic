import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';

import { buildThenServe, LOG_LINES } from './e2e-web-server.mjs';
import { tempBase } from './temp-base.mjs';

function run(build, serve = 'echo served') {
  const cwd = mkdtempSync(join(tempBase(), 'web-server-'));
  try {
    return spawnSync('/bin/sh', ['-c', buildThenServe('admin', build, serve)], {
      cwd,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, CANARY: 'environment-canary' },
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

it('a failed build shows its last lines, both streams, and keeps its exit code', () => {
  const result = run(
    'for i in $(seq 1 300); do echo "line $i"; done; echo "cause on stdout"; echo "cause on stderr" >&2; exit 3',
  );
  assert.equal(result.status, 3);
  assert.match(result.stderr, /RED web server admin: the build ended with exit code 3/);
  assert.match(result.stderr, /cause on stdout/);
  assert.match(result.stderr, /cause on stderr/);
  assert.equal(result.stderr.trimEnd().split('\n').length, LOG_LINES + 1);
  assert.doesNotMatch(result.stdout, /served/);
  assert.doesNotMatch(result.stderr, /environment-canary/);
});

it('a command inside the build that fails stops it, and the server never starts', () => {
  const result = run('echo "first step" && false && echo "second step"');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /first step/);
  assert.doesNotMatch(result.stdout + result.stderr, /second step|served/);
});

it('a good build and a running server stay quiet, and Playwright can kill both without a report', async () => {
  const cwd = mkdtempSync(join(tempBase(), 'web-server-'));
  const command = buildThenServe(
    'admin',
    'echo noise; echo warning >&2',
    'echo "request line"; echo "server error" >&2; exec sleep 60',
  );
  // Like Playwright: a process group of its own that ends with SIGKILL.
  const child = spawn('/bin/sh', ['-c', command], { cwd, detached: true });
  const output = { stdout: '', stderr: '' };
  for (const stream of ['stdout', 'stderr']) {
    child[stream].setEncoding('utf8').on('data', data => (output[stream] += data));
  }
  try {
    while (!output.stderr.includes('server error')) await once(child.stderr, 'data');
    process.kill(-child.pid, 'SIGKILL');
    await once(child, 'close');
    assert.deepEqual(output, { stdout: '', stderr: 'server error\n' });
    assert.equal(
      readFileSync(join(cwd, 'tmp/e2e/web-server-admin-server.log'), 'utf8'),
      'request line\n',
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

/** The web servers of the Playwright configuration, with both of them switched on. */
async function configuredServers() {
  const directory = Object.getOwnPropertyDescriptor(globalThis, '__dirname');
  const layout = process.env['E2E_LAYOUT'];
  Object.defineProperty(globalThis, '__dirname', {
    configurable: true,
    value: join(import.meta.dirname, '../e2e'),
  });
  process.env['E2E_LAYOUT'] = '1';
  try {
    const { default: config } = await import('../e2e/playwright.config.ts?web-server');
    return config.webServer;
  } finally {
    if (layout === undefined) delete process.env['E2E_LAYOUT'];
    else process.env['E2E_LAYOUT'] = layout;
    if (directory) Object.defineProperty(globalThis, '__dirname', directory);
    else delete globalThis.__dirname;
  }
}

it('every configured server that fails after a good build shows both of its streams', async () => {
  const servers = await configuredServers();
  assert.deepEqual(
    servers.map(server => /tmp\/e2e\/web-server-(\w+)\.log/.exec(server.command)?.[1]),
    ['admin', 'public'],
  );
  const directory = mkdtempSync(join(tempBase(), 'web-server-'));
  try {
    // The real command of each server, with a build that works and a server that cannot start.
    writeFileSync(
      join(directory, 'corepack'),
      `#!/bin/sh
case "$*" in
"yarn build:"*) echo "build noise" ;;
*) echo "cause on stdout of $*"; echo "cause on stderr of $*" >&2; exit "$SERVER_EXIT" ;;
esac
`,
      { mode: 0o755 },
    );
    symlinkSync('corepack', join(directory, 'node'));
    const starts = { admin: 'e2e/server/admin-static.ts', public: 'yarn serve:ssr:public' };
    for (const [index, [name, start]] of Object.entries(starts).entries()) {
      for (const exit of [7, 0]) {
        const result = spawnSync('/bin/sh', ['-c', servers[index].command], {
          cwd: directory,
          encoding: 'utf8',
          env: {
            PATH: `${directory}:/usr/bin:/bin`,
            SERVER_EXIT: String(exit),
            CANARY: 'environment-canary',
          },
        });
        assert.equal(result.status, exit, name);
        assert.equal(result.stdout, '');
        assert.deepEqual(result.stderr.trimEnd().split('\n'), [
          `cause on stderr of ${start}`,
          `RED web server ${name}: the server ended with exit code ${exit}; the last lines of tmp/e2e/web-server-${name}-server.log:`,
          `cause on stdout of ${start}`,
        ]);
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
