import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./license-inventory.mjs', import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(join(process.cwd(), 'inventory-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const put = (file, value) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), typeof value === 'string' ? value : JSON.stringify(value));
  };
  put('backend/vendor/composer/installed.json', {
    packages: [
      { name: 'a/main', version: '1' },
      { name: 'b/dev', version: '1' },
    ],
  });
  put('backend/composer.lock', {
    packages: [{ name: 'a/main', version: '1', license: ['MIT'], authors: [{ name: 'A' }] }],
    'packages-dev': [{ name: 'b/dev', version: '1', license: ['ISC', 'MIT'] }],
  });
  put('backend/vendor/b/dev/LICENSE', 'Copyright (c) 2024 Example | Team <private@example.org>');
  put('frontend/yarn.lock', '  resolution: "app@workspace:."\n');
  const file = 'docs/third-party-dependencies.md';
  put(file, '');
  return {
    put,
    read: () => readFileSync(join(cwd, file), 'utf8'),
    run: (arg = '--write') => spawnSync(process.execPath, [script, arg], { cwd, encoding: 'utf8' }),
  };
}

test('writes both locks, merges nested versions and patches and checks the result', t => {
  const { put, run, read } = fixture(t);
  put(
    'frontend/yarn.lock',
    [
      '  resolution: "app@workspace:."',
      '  resolution: "tool@npm:1"',
      '  resolution: "tool@patch:tool@npm%3A1#builtin::version=1&hash=abc"',
      '  resolution: "tool@npm:2"',
      '  resolution: "@tool/linux@npm:2"',
      '  conditions: os=linux',
    ].join('\n'),
  );
  put('frontend/node_modules/tool/package.json', { name: 'tool', version: '1', license: 'MIT' });
  put(
    'frontend/node_modules/tool/LICENSE',
    'Copyright {yyyy} {name of copyright owner}\nCopyright (c) 2024',
  );
  put('frontend/node_modules/tool/LICENSE-3RD-PARTY.txt', 'Copyright Other');
  put('frontend/node_modules/tool/node_modules/tool/package.json', {
    name: 'tool',
    version: '2',
    licenses: [{ type: 'ISC' }],
    optionalDependencies: { '@tool/linux': '2' },
  });
  put('frontend/node_modules/tool/node_modules/tool/index.js', '// Copyright Example');
  const missing = run('.');
  assert.equal(missing.status, 1);
  assert.match(
    missing.stderr,
    /missing npm @tool\/linux.*node bin\/check\/license-inventory\.mjs --write/,
  );
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const report = read();
  assert.ok(report.includes('| Composer | a/main | MIT | Holder unknown. Author credit — A |'));
  assert.ok(
    report.includes('| Composer | b/dev | ISC OR MIT | Copyright (c) 2024 Example &#124; Team |'),
  );
  assert.ok(
    report.includes('| npm | @tool/linux | ISC | Holder unknown (package not installed) |'),
  );
  assert.ok(
    report.includes(
      '| npm | tool | ISC / MIT | Holder unknown (no named credit in metadata) / Copyright Example |',
    ),
  );
  assert.doesNotMatch(report, /private@example|Copyright Other|yyyy|workspace/);
  assert.equal(run('.').status, 0);
  assert.equal(run().status, 0);
  assert.equal(read(), report);
});

test('missing release metadata and unsupported resolutions preserve the previous inventory', t => {
  const { put, run, read } = fixture(t);
  assert.equal(run().status, 0);
  const before = read();
  put('frontend/node_modules/tool/package.json', { name: 'tool', version: '1', license: 'MIT' });
  put('frontend/yarn.lock', '  resolution: "tool@npm:2"');
  assert.match(run().stderr, /Missing metadata for tool@2/);
  put('frontend/yarn.lock', '  resolution: "tool@file:local"');
  assert.match(run().stderr, /Unsupported Yarn resolution/);
  put('frontend/yarn.lock', '');
  put('backend/vendor/composer/installed.json', { packages: [] });
  assert.match(run().stderr, /Install the locked Composer version of a\/main/);
  assert.equal(read(), before);
});

test('uses explicit metadata before a platform fallback and rejects unknown licences', t => {
  const { put, run, read } = fixture(t);
  put('frontend/yarn.lock', '  resolution: "fsevents@npm:2.3.3"\n  conditions: os=darwin');
  assert.equal(run().status, 0);
  assert.ok(read().includes('| npm | fsevents | MIT | Holder unknown (package not installed) |'));
  const manifest = { name: 'fsevents', version: '2.3.3', copyright: 'Example Inc.' };
  put('frontend/node_modules/fsevents/package.json', manifest);
  assert.match(run().stderr, /Missing licence for npm fsevents/);
  put('frontend/node_modules/fsevents/package.json', { ...manifest, license: 'ISC' });
  assert.equal(run().status, 0);
  assert.ok(read().includes('| npm | fsevents | ISC | Copyright Example Inc. |'));
});
