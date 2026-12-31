// Regression tests of the delivery check (`yarn test:tools`): fixtures are created in the temporary directory.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

import { FAKE_MARKERS, MARKERS, check } from './delivery-check.mjs';
import { tempBase } from './temp-base.mjs';

// Every folder a case creates goes when the file ends, also when a case fails (#1895).
const made = [];
after(() => made.forEach(dir => rmSync(dir, { recursive: true, force: true })));

function dist(files) {
  const root = mkdtempSync(join(tempBase(), 'delivery-check-'));

  made.push(root);

  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), content);
  }

  return root;
}

const BANNER = '/*! axe v4.13.0\n * Copyright (c) 2026 Deque Systems, Inc.\n */';

describe('check', () => {
  it('fails an admin bundle that contains a fake API, as the development build does', () => {
    const fake = readFileSync(
      join(import.meta.dirname, '../libs/core/api/fake/fake-api.ts'),
      'utf8',
    );
    const root = dist({ 'admin/browser/main-ABCDEFGH.js': `class n{source="${FAKE_MARKERS[0]}"}` });

    assert.ok(fake.includes(`'${FAKE_MARKERS[0]}'`), 'the marker is the one the fakes carry');
    assert.deepEqual(check([root]).problems, [
      `${join(root, 'admin/browser/main-ABCDEFGH.js')}: fake API marker "${FAKE_MARKERS[0]}"`,
    ]);
  });

  it('passes a clean build output', () => {
    const { problems, files } = check([
      dist({ 'browser/main.js': 'console.log(1)', 'server/server.mjs': 'export {}' }),
    ]);

    assert.deepEqual(problems, []);
    assert.equal(files, 2);
  });

  it('finds the banner, a nested file and a minified one-liner, and names file and marker only', () => {
    const root = dist({
      'browser/main.js': 'console.log(1)',
      'browser/chunks/vendor/a.js': `${BANNER}\nvar x=1;`,
      'server/server.mjs': `${'a'.repeat(2_000_000)};window.axe.run(document).then(r=>r);`,
    });
    const { problems } = check([root]);

    assert.deepEqual(problems, [
      `${join(root, 'browser/chunks/vendor/a.js')}: axe marker "Deque Systems"`,
      `${join(root, 'server/server.mjs')}: axe marker "axe.run("`,
    ]);
  });

  it('finds every marker', () => {
    for (const marker of MARKERS) {
      assert.equal(check([dist({ 'a.js': `x ${marker} y` })]).problems.length > 0, true, marker);
    }
  });

  it('fails closed on a missing directory, an empty directory and a directory with only empty subfolders', () => {
    const empty = dist({});
    const nested = dist({});

    mkdirSync(join(nested, 'a/b'), { recursive: true });
    assert.match(check([join(tmpdir(), 'delivery-check-missing')]).problems[0], /does not exist/);
    assert.match(check([empty]).problems[0], /no file found/);
    assert.match(check([nested]).problems[0], /no file found/);
    assert.equal(
      check([dist({ 'a.js': 'x' }), join(tmpdir(), 'delivery-check-missing')]).problems.length,
      1,
    );
  });
});
