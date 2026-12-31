import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { checkInitial } from './public-initial-check.mjs';

const source = 'libs/project/blocks/demo-block.ts';
const fixture = (kind, source = 'libs/project/blocks/demo-block.ts') => ({
  outputs: {
    'main-ABC.js': {
      entryPoint: 'apps/public/src/main.ts',
      inputs: {},
      imports: [{ path: 'shared.js', kind: 'import-statement' }],
    },
    'shared.js': { inputs: {}, imports: [{ path: 'block.js', kind }] },
    'block.js': { inputs: { [source]: { bytesInOutput: 100 } }, imports: [], bytes: 100 },
  },
});

describe('public initial chunks', () => {
  for (const context of ['newsletter', 'media', 'website', 'accounts', 'project'])
    it('keeps ' + context + ' admin code lazy', () => {
      const source = 'libs/core/contexts/' + context + '/admin/example.ts';
      assert.deepEqual(checkInitial(fixture('dynamic-import', source)), []);
      assert.deepEqual(checkInitial(fixture('import-statement', source)), [
        `context admin code in public initial chunk: ${source}`,
      ]);
    });
  it('keeps motion outside the initial graph and refuses an oversized lazy runtime', () => {
    const source = 'libs/core/components/motion/motion-runtime.ts';
    const stats = fixture('dynamic-import', source);
    stats.outputs['block.js'].bytes = 12_000;
    assert.deepEqual(checkInitial(stats), []);
    stats.outputs['block.js'].bytes = 12_001;
    assert.deepEqual(checkInitial(stats), ['motion runtime exceeds 12000 bytes: block.js (12001)']);
    delete stats.outputs['block.js'].bytes;
    assert.deepEqual(checkInitial(stats), ['missing motion runtime byte size: block.js']);
    assert.deepEqual(checkInitial(fixture('import-statement', source)), [
      `motion in public initial chunk: ${source}; import the scene only in a lazy block or page`,
    ]);
  });
  it('keeps the managed home renderer and its content dependencies behind the route loader', () => {
    const source = 'libs/core/contexts/blog/public/managed-page.ts';
    assert.deepEqual(checkInitial(fixture('dynamic-import', source)), []);
    assert.deepEqual(checkInitial(fixture('import-statement', source)), [
      `managed page renderer in public initial chunk: ${source}; import loadManagedPage from @basic/contexts/blog for the home route`,
    ]);
  });
  it('keeps highlight.js core and grammars in lazy chunks', () => {
    for (const source of [
      'node_modules/highlight.js/lib/core.js',
      'node_modules/highlight.js/lib/languages/php.js',
    ]) {
      assert.deepEqual(checkInitial(fixture('dynamic-import', source)), []);
      assert.deepEqual(checkInitial(fixture('import-statement', source)), [
        `highlight.js in public initial chunk: ${source}; load rich-text highlighting with import()`,
      ]);
    }
  });
  it('allows lazy blocks but rejects a project block reached through a shared static chunk', () => {
    assert.deepEqual(checkInitial(fixture('dynamic-import')), []);
    assert.deepEqual(checkInitial(fixture('import-statement')), [
      `project block in public initial chunk: ${source}; register the block lazily: provideBlockComponents({ 'x-name': { loadComponent: () => import(...) } }), see docs/extension-points.md`,
    ]);
  });

  it('detects blocks by location, excluding indexes, specs and sources without emitted bytes', () => {
    for (const source of [
      'libs/project/blocks/hero.ts',
      'libs/project/blocks/cards/view.html',
      'libs/project/blocks/card.scss',
    ]) {
      const problems = checkInitial(fixture('import-statement', source));
      assert.equal(problems.length, 1);
      assert.ok(problems[0].includes(source));
      assert.ok(problems[0].includes('register the block lazily'));
    }
    for (const source of [
      'libs/project/blocks/index.ts',
      'libs/project/blocks/nested/index.ts',
      'libs/project/blocks/hero.spec.ts',
      'libs/project/pages/hero.ts',
    ]) {
      assert.deepEqual(checkInitial(fixture('import-statement', source)), []);
    }
    const stats = fixture('import-statement');
    stats.outputs['block.js'].inputs[source].bytesInOutput = 0;
    assert.deepEqual(checkInitial(stats), []);
  });

  it('fails closed for absent entries, chunks or source attribution', () => {
    assert.deepEqual(checkInitial({}), ['expected one public main entry in browser stats']);
    const stats = fixture('import-statement');
    delete stats.outputs['block.js'];
    assert.deepEqual(checkInitial(stats), ['missing chunk or source inputs: block.js']);
    delete stats.outputs['shared.js'].inputs;
    assert.deepEqual(checkInitial(stats), ['missing chunk or source inputs: shared.js']);
  });
});
