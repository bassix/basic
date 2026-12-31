// Regression tests of the license gate (`yarn test:tools`).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { after, describe, it } from 'node:test';

import {
  DEV_EXCEPTIONS,
  allowed,
  collect,
  devRejected,
  fontsWithoutLicense,
  rejected,
} from './license-lib.mjs';
import { tempBase } from './temp-base.mjs';

describe('allowed', () => {
  it('accepts the allowlisted licenses', () => {
    for (const id of [
      'MIT',
      'BSD-2-Clause',
      'BSD-3-Clause',
      'Apache-2.0',
      'ISC',
      '0BSD',
      'CC0-1.0',
      'Unlicense',
    ]) {
      assert.equal(allowed(id), true, id);
    }
  });

  it('rejects other and unknown licenses', () => {
    for (const id of [
      'GPL-3.0-only',
      'LGPL-2.1-or-later',
      'UNKNOWN',
      'SEE LICENSE IN LICENSE',
      '',
    ]) {
      assert.equal(allowed(id), false, id);
    }
  });

  it('passes OR when one side is allowed and AND only when both are', () => {
    assert.equal(allowed('MIT OR GPL-3.0-only'), true);
    assert.equal(allowed('MIT AND GPL-3.0-only'), false);
    assert.equal(allowed('MIT AND ISC'), true);
  });

  it('keeps the SPDX grouping (parentheses are not dropped)', () => {
    assert.equal(allowed('GPL-3.0-only AND (MIT OR Apache-2.0)'), false);
    assert.equal(allowed('(MIT OR Apache-2.0) AND GPL-3.0-only'), false);
    assert.equal(allowed('(MIT OR GPL-3.0-only) AND ISC'), true);
    assert.equal(allowed('GPL-3.0-only OR MIT AND ISC'), true);
    assert.equal(allowed('GPL-3.0-only AND MIT OR GPL-2.0-only'), false);
  });

  it('fails closed on a malformed expression', () => {
    for (const expression of [
      '(MIT',
      'MIT)',
      'MIT OR',
      'AND MIT',
      'MIT MIT',
      'MIT WITH )',
      'MIT WITH Unknown-Exception',
    ]) {
      assert.equal(allowed(expression), false, expression);
    }
  });
});

// Every folder a case creates goes when the file ends, also when a case fails (#1895).
const made = [];
after(() => made.forEach(dir => rmSync(dir, { recursive: true, force: true })));

function project(layout) {
  const root = mkdtempSync(join(tempBase(), 'license-check-'));

  made.push(root);

  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'app',
      dependencies: layout.dependencies,
      devDependencies: layout.devDependencies,
    }),
  );

  for (const [name, manifest] of Object.entries(layout.installed ?? {})) {
    mkdirSync(join(root, 'node_modules', name), { recursive: true });
    writeFileSync(
      join(root, 'node_modules', name, 'package.json'),
      JSON.stringify({ name, version: '1.0.0', ...manifest }),
    );
  }

  return root;
}

describe('collect', () => {
  it('reports a required dependency that is not installed', () => {
    const { seen, unresolved } = collect(project({ dependencies: { missing: '^1' } }));

    assert.equal(seen.size, 0);
    assert.equal(unresolved.length, 1);
    assert.match(unresolved[0], /missing/);
  });

  it('walks transitive dependencies and reports an unallowed license', () => {
    const root = project({
      dependencies: { a: '1' },
      installed: {
        a: { license: 'MIT', dependencies: { b: '1' } },
        b: { license: 'GPL-3.0-only' },
      },
    });
    const { seen, unresolved } = collect(root);

    assert.deepEqual(unresolved, []);
    assert.equal(seen.size, 2);
    assert.deepEqual(
      rejected(seen).map(([key]) => key),
      ['b@1.0.0'],
    );
  });

  it('accepts a justified exception', () => {
    const root = project({
      dependencies: { argparse: '1' },
      installed: { argparse: { license: 'Python-2.0' } },
    });

    assert.deepEqual(rejected(collect(root).seen), []);
  });
});

describe('dev walk and DEV_EXCEPTIONS', () => {
  const devRejects = layout =>
    devRejected(collect(project(layout), { dev: true }).seen).map(([key]) => key);

  it('rejects an unlisted copyleft or MPL-2.0 dev package, also deep in the tree', () => {
    for (const license of ['GPL-3.0-only', 'MPL-2.0']) {
      const layout = {
        devDependencies: { tool: '1' },
        installed: { tool: { license: 'MIT', dependencies: { deep: '1' } }, deep: { license } },
      };

      assert.deepEqual(devRejects(layout), ['deep@1.0.0'], license);
    }
  });

  it('rejects a listed name under another license than the excepted one', () => {
    const layout = {
      devDependencies: { 'axe-core': '1' },
      installed: { 'axe-core': { license: 'GPL-3.0-only' } },
    };

    assert.deepEqual(devRejects(layout), ['axe-core@1.0.0']);
  });

  it('accepts an allowlisted dev package and an excepted one with the matching license', () => {
    const layout = {
      devDependencies: {
        plain: '1',
        'axe-core': '1',
        'lightningcss-linux-x64-gnu': '1',
        argparse: '1',
      },
      installed: {
        plain: { license: 'MIT' },
        'axe-core': { license: 'MPL-2.0' },
        'lightningcss-linux-x64-gnu': { license: 'MPL-2.0' },
        argparse: { license: 'Python-2.0' },
      },
    };

    assert.deepEqual(devRejects(layout), []);
  });

  it('does not honour production exceptions or wildcards in the dev tree', () => {
    const layout = {
      devDependencies: {
        argparse: '1',
        '@fontsource-variable/jetbrains-mono': '1',
        'lightningcss-unreviewed-tool': '1',
      },
      installed: {
        argparse: { license: 'GPL-3.0-only' },
        '@fontsource-variable/jetbrains-mono': { license: 'OFL-1.1' },
        'lightningcss-unreviewed-tool': { license: 'MPL-2.0' },
      },
    };

    assert.deepEqual(devRejects(layout).sort(), [
      '@fontsource-variable/jetbrains-mono@1.0.0',
      'argparse@1.0.0',
      'lightningcss-unreviewed-tool@1.0.0',
    ]);
  });

  it('finishes on a dependency cycle and lists both packages once', () => {
    const layout = {
      devDependencies: { a: '1' },
      installed: {
        a: { license: 'MIT', dependencies: { b: '1' } },
        b: { license: 'MIT', dependencies: { a: '1' } },
      },
    };
    const { seen, unresolved } = collect(project(layout), { dev: true });

    assert.deepEqual([...seen.keys()], ['a@1.0.0', 'b@1.0.0']);
    assert.deepEqual(unresolved, []);
  });

  // A synchronous endless loop cannot be interrupted by a test timeout: run the walk in a child process with a limit.
  it('terminates with a relative root and a missing optional dependency', () => {
    const layout = {
      devDependencies: { tool: '1' },
      installed: { tool: { license: 'MIT', optionalDependencies: { absent: '1' } } },
    };
    const root = relative(process.cwd(), project(layout));
    const lib = join(import.meta.dirname, 'license-lib.mjs');
    const script = `import(${JSON.stringify(lib)}).then(({ collect }) => {
      const { seen, unresolved } = collect(${JSON.stringify(root)}, { dev: true });
      console.log(JSON.stringify({ seen: [...seen.keys()], unresolved }));
    })`;
    const run = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 10_000 });

    assert.equal(run.status, 0, run.error?.message ?? run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), { seen: ['tool@1.0.0'], unresolved: [] });
  });

  it('follows optional dependencies, ignores a missing optional one and reports a missing required one', () => {
    const layout = {
      devDependencies: { tool: '1' },
      installed: {
        tool: {
          license: 'MIT',
          optionalDependencies: { absent: '1', native: '1' },
          dependencies: { gone: '1' },
        },
        native: { license: 'GPL-3.0-only' },
      },
    };
    const { seen, unresolved } = collect(project(layout), { dev: true });

    assert.deepEqual(
      devRejected(seen).map(([key]) => key),
      ['native@1.0.0'],
    );
    assert.equal(unresolved.length, 1);
    assert.match(unresolved[0], /gone/);
  });

  it('keeps the production gate unchanged: devDependencies are not walked, DEV_EXCEPTIONS do not count', () => {
    const layout = {
      dependencies: { 'axe-core': '1' },
      devDependencies: { other: '1' },
      installed: { 'axe-core': { license: 'MPL-2.0' }, other: { license: 'GPL-3.0-only' } },
    };
    const { seen } = collect(project(layout));

    assert.deepEqual(
      rejected(seen).map(([key]) => key),
      ['axe-core@1.0.0'],
    );
  });

  it('keeps the list tight: every entry has a reason and an exact name without wildcard', () => {
    assert.ok(DEV_EXCEPTIONS.every(entry => entry.reason.includes('test/build only')));
    assert.deepEqual(
      DEV_EXCEPTIONS.filter(entry => entry.name.includes('*')),
      [],
    );
  });
});

describe('fontsWithoutLicense', () => {
  const fonts = files => {
    const root = mkdtempSync(join(tempBase(), 'fonts-'));

    made.push(root);

    for (const file of files) {
      mkdirSync(join(root, file, '..'), { recursive: true });
      writeFileSync(join(root, file), 'x');
    }

    return root;
  };

  it('accepts a font folder with OFL.txt or LICENSE next to the font files', () => {
    assert.deepEqual(
      fontsWithoutLicense(fonts(['a/A.woff2', 'a/OFL.txt', 'b/B.ttf', 'b/LICENSE'])),
      [],
    );
  });

  it('reports a folder with font files and no license file', () => {
    const root = fonts(['a/A.woff2', 'a/OFL.txt', 'b/B.woff2', 'b/readme.md']);

    assert.deepEqual(fontsWithoutLicense(root), [join(root, 'b')]);
  });

  it('accepts a missing fonts folder', () => {
    assert.deepEqual(fontsWithoutLicense(join(tmpdir(), 'does-not-exist-fonts')), []);
  });
});
