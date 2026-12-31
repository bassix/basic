import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { generateModuleHomes } from './module-homes.mjs';

test('discovers a new context and composes homes by registration order and parent', async t => {
  const core = mkdtempSync(join(tmpdir(), 'module-homes-'));
  t.after(() => rmSync(core, { recursive: true, force: true }));
  function add(id, registration) {
    const dir = join(core, 'contexts', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'descriptor.ts'), `export const registration = ${registration};`);
  }

  add('area', "{ order: 20, module: nested => ({ id: 'area', nested }) }");
  add('child', "{ order: 10, parent: 'area', module: { id: 'child' } }");
  await generateModuleHomes(core);
  const url = pathToFileURL(join(core, 'module-homes.generated.ts'));
  const original = await import(url.href);
  assert.deepEqual(original.MODULE_HOMES, [{ id: 'area', nested: { id: 'child' } }]);

  add('new-home', "{ order: 10, module: { id: 'new-home' } }");
  await generateModuleHomes(core);
  const updated = await import(url.href + '?updated');
  assert.deepEqual(updated.MODULE_HOMES, [{ id: 'new-home' }, ...original.MODULE_HOMES]);

  add('duplicate', "{ order: 30, parent: 'area', module: { id: 'duplicate' } }");
  await assert.rejects(generateModuleHomes(core), /occupied parent/);
});
