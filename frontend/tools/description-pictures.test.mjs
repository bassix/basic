import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { overflows } from '../libs/core/pages-default/starter-pictures/sketch.ts';

import { files, PICTURES, scenes } from './description-pictures.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = file => readFileSync(join(root, file), 'utf8');
// a build-out keeps the pictures but not the articles that some of them take their labels from
const complete = existsSync(join(root, 'frontend/libs/core/pages-default/starter-topics/content'));

it('keeps the pictures of the description up to date (node tools/description-pictures.mjs)', () => {
  const drawn = files();
  for (const [name, content] of Object.entries(drawn)) {
    assert.equal(read(join(PICTURES, name)), content, name);
  }
  const stored = readdirSync(join(root, PICTURES)).sort();
  if (complete) assert.deepEqual(stored, Object.keys(drawn).sort());
});

it('has room for every label', () => {
  for (const [name, { scene }] of Object.entries(scenes())) {
    assert.deepEqual(scene.texts.filter(overflows), [], name);
    assert.ok(scene.texts.length > 5, name);
  }
});

it('stands on its own: a text alternative, both colour schemes, nothing loaded', () => {
  for (const [name, content] of Object.entries(files())) {
    assert.match(content, /<title>[^<]{80,}<\/title>/, name);
    assert.match(content, /@media \(prefers-color-scheme:dark\)/, name);
    assert.doesNotMatch(content, /<script|<image|href=|url\(|@import/, name);
  }
});

it('uses each picture in a text, with a text alternative there as well', () => {
  const texts = [
    'docs/overview.md',
    ...readdirSync(join(root, 'docs/description')).map(name => join('docs/description', name)),
  ].map(read);
  for (const name of readdirSync(join(root, PICTURES))) {
    const use = new RegExp(`!\\[[^\\]]{80,}\\]\\([./]*images/description/${name}\\)`);
    assert.ok(
      texts.some(text => use.test(text)),
      name,
    );
  }
});
