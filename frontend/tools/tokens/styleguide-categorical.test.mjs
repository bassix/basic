import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { it } from 'node:test';
import { URL } from 'node:url';

import { pairingRows } from '../../libs/core/testing/contrast-report.ts';

import { generate } from './build.mjs';
import { validate } from './check.mjs';

const design = new URL('../../../design/', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, design), 'utf8'));

it('matches the Basic report pairings in both schemes with six categorical colours', () => {
  const colors = read('examples/categorical.json');
  const input = { ...read('tokens.default.json'), categorical: colors };
  const pairs = read('contrast-pairs.json');

  assert.equal(colors.length, 6);
  assert.deepEqual(validate(input, pairs, read('tokens.schema.json')), []);

  // Check the JSON consumed by the page, including which contrast pairs reach the style guide.
  const { files, themes } = generate(input, pairs);
  const file = name => Object.entries(files).find(([path]) => basename(path) === name)?.[1];
  const data = JSON.parse(file('styleguide-data.json'));
  const report = file('tokens.report.md');

  assert.deepEqual(
    data.presets.map(preset => preset.id),
    themes.map(theme => theme.theme),
  );
  const basic = data.presets.find(preset => preset.id === 'basic');
  for (const scheme of ['light', 'dark']) {
    const { actual, expected } = pairingRows(report, basic.pairings, scheme);

    assert.equal(expected.filter(([role]) => role.startsWith('on-cat-')).length, 6);
    assert.deepEqual(actual, expected, scheme);
  }
});
