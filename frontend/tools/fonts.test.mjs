// Checks of the committed Jost font (docs/fonts.md): file, checksum, licence, wiring and that Inter is gone
// from the starter. design/tokens.json is the build-out's (R-41-01) and may name any self-hosted family:
// tools/brand/build.test.mjs checks that.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { variableFontsWithoutStat } from './brand/font-tables.mjs';
import { fontsWithoutLicense } from './license-lib.mjs';
import { tempBase } from './temp-base.mjs';

const frontend = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(frontend, '..');
const read = path => readFileSync(join(repo, path), 'utf8');
const fontFile = join(frontend, 'assets/fonts/jost/Jost-latin-wght.woff2');

describe('committed Jost font', () => {
  it('is a WOFF2 file whose sha256 is the one recorded in docs/fonts.md', () => {
    const bytes = readFileSync(fontFile);
    const recorded = /Output sha256 \| `([0-9a-f]{64})`/.exec(read('docs/fonts.md'));

    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'wOF2');
    assert.ok(recorded, 'docs/fonts.md must record the output sha256');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), recorded[1]);
  });

  it('ships the OFL text next to the font and lists Jost in docs/versions.md', () => {
    const licence = readFileSync(join(frontend, 'assets/fonts/jost/OFL.txt'), 'utf8');

    assert.match(licence, /SIL Open Font License,? Version 1\.1/i);
    assert.match(licence, /Copyright .*Jost Project Authors/);
    assert.deepEqual(fontsWithoutLicense(join(frontend, 'assets/fonts')), []);
    assert.match(read('docs/versions.md'), /\| Jost [^|]*\| 3\.7 [^|]*\| OFL-1\.1 \|/);
  });

  it('is wired as one @font-face block (inline in index.html), one token family, preload and asset URL', () => {
    const styles = read('frontend/apps/public/src/index.html');
    const tokens = JSON.parse(read('design/tokens.default.json'));
    const faces = styles.match(/@font-face\s*\{[^}]*font-family:\s*'Jost Variable'[^}]*\}/g) ?? [];

    assert.equal(faces.length, 1);
    assert.match(faces[0], /font-weight:\s*100 900;/);
    assert.match(faces[0], /font-display:\s*swap;/);
    assert.equal(tokens.font.sans.family, 'Jost Variable');
    assert.deepEqual(tokens.font.heading, { use: 'sans' });
    assert.deepEqual(tokens.font.body, { use: 'sans' });
    assert.match(
      read('frontend/angular.json'),
      /"input": "assets\/fonts\/jost",\s*"output": "\/fonts\/jost\/"/,
    );
  });

  // Safari takes a preloaded font of the running session for the next page without asking, whatever Cache-Control says
  // (#3065). The address therefore changes with the file.
  it('has an address with its checksum, the same in the preload and the face of both apps and in the brand build', () => {
    const [, sum] = /Output sha256 \| `([0-9a-f]{8})/.exec(read('docs/fonts.md'));
    const address = `fonts/jost/Jost-latin-wght.woff2?v=${sum}`;

    for (const [app, prefix] of [
      ['public', '/'],
      ['admin', ''],
    ]) {
      const html = read(`frontend/apps/${app}/src/index.html`);
      const [, preload] = /rel="preload"\s+href="([^"]*jost[^"]*)"/.exec(html);
      const [, face] = /url\('([^']*jost[^']*)'\)/.exec(html);

      assert.deepEqual([preload, face], [prefix + address, prefix + address], app);
    }
    assert.ok(read('frontend/tools/brand/build.mjs').includes(`'/${address}'`));
  });

  it('leaves no Inter in the default tokens, styles, index.html, angular.json and package.json', () => {
    for (const path of [
      'design/tokens.default.json',
      'design/tokens.schema.json',
      'frontend/apps/public/src/styles.scss',
      'frontend/apps/public/src/index.html',
      'frontend/angular.json',
      'frontend/package.json',
    ]) {
      assert.doesNotMatch(read(path), /\bInter\b|fontsource-variable\/inter/i, path);
    }
  });
});

describe('variable fonts in Safari, on iPhone and iPad (#3065)', () => {
  it('the text and the code font of the starter have the table STAT', () => {
    for (const root of ['assets/fonts', 'node_modules/@fontsource-variable/jetbrains-mono']) {
      // A folder that is missing or empty proves nothing (#3053).
      const files = readdirSync(join(frontend, root), { recursive: true });
      assert.ok(
        files.some(name => name.endsWith('.woff2')),
        `${root} holds no font`,
      );
      assert.deepEqual(variableFontsWithoutStat(join(frontend, root)), [], root);
    }
  });

  it('finds a variable font that lost STAT, in a folder below as well, and no other file', () => {
    const root = mkdtempSync(join(tempBase(), 'fonts-'));
    // A header and a table directory with these tags, all of length 0.
    const font = (...tags) => {
      const header = Buffer.alloc(48);
      header.write('wOF2', 'latin1');
      header.writeUInt16BE(tags.length, 12);
      return Buffer.concat([header, ...tags.map(tag => Buffer.from(`\x3f${tag}\0`, 'latin1'))]);
    };

    try {
      const shipped = readFileSync(fontFile);
      const lost = join(root, 'family', 'Lost.woff2');
      mkdirSync(dirname(lost));
      // The shipped file under another table name is a font without STAT.
      shipped.write('XXXX', shipped.indexOf('STAT', 48, 'latin1'), 'latin1');
      writeFileSync(lost, shipped);
      writeFileSync(join(root, 'small.woff2'), font('glyf', 'fvar'));
      writeFileSync(join(root, 'described.woff2'), font('STAT', 'fvar'));
      writeFileSync(join(root, 'one-weight.woff2'), font('glyf'));
      writeFileSync(join(root, 'notes.txt'), font('fvar'));

      assert.deepEqual(variableFontsWithoutStat(root), [lost, join(root, 'small.woff2')]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
