import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';

import { publicTranslation } from './public-translations.mjs';
import { tempBase } from './temp-base.mjs';

it('resolves 404 metadata from project overrides while retaining untranslated core siblings', () => {
  const root = mkdtempSync(join(tempBase(), 'public-translations-'));
  try {
    const write = (namespace, filename, catalogue) => {
      const directory = join(root, 'libs', namespace, 'i18n', 'de');
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, filename), JSON.stringify(catalogue));
    };
    const key = 'error.notFound.description';
    write('core', 'core.json', {
      error: { notFound: { title: 'Core title', description: 'Core description' } },
    });
    write('project', 'pages.json', {});
    assert.equal(publicTranslation('de', key, root), 'Core description');

    write('project', 'pages.json', {
      error: { notFound: { description: 'Project description & details' } },
    });
    assert.equal(publicTranslation('de', key, root), 'Project description & details');
    assert.equal(publicTranslation('de', 'error.notFound.title', root), 'Core title');

    // Replacing an ancestor with a scalar or array must not fall back to the core subtree.
    for (const notFound of [null, [], 'replacement']) {
      write('project', 'pages.json', { error: { notFound } });
      assert.throws(() => publicTranslation('de', key, root), /Missing public translation/);
    }
    rmSync(join(root, 'libs/project/i18n/de/pages.json'));
    assert.throws(() => publicTranslation('de', key, root), { code: 'ENOENT' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
