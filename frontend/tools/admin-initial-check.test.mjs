import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { checkInitial } from './admin-initial-check.mjs';

const fixture = (source, kind) => ({
  outputs: {
    'main-ABC.js': {
      entryPoint: 'apps/admin/src/main.ts',
      inputs: {},
      imports: [{ path: 'shared.js', kind: 'import-statement' }],
    },
    'shared.js': { inputs: {}, imports: [{ path: 'feature.js', kind }] },
    'feature.js': {
      inputs: { [source]: { bytesInOutput: 100 } },
      imports: [{ path: 'shared.js', kind: 'import-statement' }],
    },
  },
});

describe('admin initial chunks', () => {
  it('allows the frame and Media behind lazy imports but rejects a static path through shared chunks', () => {
    for (const source of [
      'libs/core/features/admin-layout/admin-frame.ts',
      'libs/core/contexts/media/admin/media/media-upload-dock.ts',
      'libs/core/contexts/media/admin/media/media-upload-queue.ts',
      'libs/core/contexts/media/admin/media/media-duplicate-dialog.ts',
    ]) {
      assert.deepEqual(checkInitial(fixture(source, 'dynamic-import')), []);
      assert.deepEqual(checkInitial(fixture(source, 'import-statement')), [
        `lazy admin feature in initial chunk: ${source}; import route guards and metadata directly instead of the admin-layout barrel`,
      ]);
    }
  });

  it('keeps account forms and the password dialog behind lazy imports', () => {
    for (const source of [
      'libs/core/contexts/accounts/shared/email-change-form/email-change-form.ts',
      'libs/core/contexts/accounts/shared/signed-in-devices/signed-in-devices.ts',
      '/workspace/frontend/libs/core/contexts/accounts/shared/password-confirmation-dialog/password-confirmation-dialog.ts',
    ]) {
      assert.deepEqual(checkInitial(fixture(source, 'dynamic-import')), []);
      assert.deepEqual(checkInitial(fixture(source, 'import-statement')), [
        `lazy auth feature in initial chunk: ${source}; import eager auth services and helpers directly instead of the auth barrel`,
      ]);
      const stats = fixture(source, 'import-statement');
      stats.outputs['feature.js'].inputs[source].bytesInOutput = 0;
      assert.deepEqual(checkInitial(stats), []);
    }
  });

  it('allows route guards, metadata, sign-in and tree-shaken feature inputs', () => {
    for (const source of [
      'libs/core/features/admin-layout/admin-guards.ts',
      'libs/core/features/admin-layout/admin-page.ts',
      'libs/core/contexts/accounts/admin/auth/admin-login.ts',
      'libs/core/contexts/accounts/shared/password-confirmation.ts',
      'libs/core/contexts/accounts/shared/return-to.ts',
    ]) {
      assert.deepEqual(checkInitial(fixture(source, 'import-statement')), []);
    }
    const source = 'libs/core/features/admin-layout/admin-frame.ts';
    const stats = fixture(source, 'import-statement');
    stats.outputs['feature.js'].inputs[source].bytesInOutput = 0;
    assert.deepEqual(checkInitial(stats), []);
  });

  it('keeps the pages of project modules behind their descriptors', () => {
    const page = 'libs/project/admin/services/services-page.ts';

    assert.deepEqual(checkInitial(fixture('libs/project/admin/index.ts', 'import-statement')), []);
    assert.deepEqual(checkInitial(fixture(page, 'dynamic-import')), []);
    assert.deepEqual(checkInitial(fixture(page, 'import-statement')), [
      `project module page in initial chunk: ${page}; keep its import inside loadComponent of libs/project/admin/index.ts, see docs/extension-points.md`,
    ]);
  });

  it('fails closed without an entry or complete chunk attribution', () => {
    assert.deepEqual(checkInitial({}), ['expected one admin main entry in browser stats']);
    const stats = fixture('libs/core/features/admin-layout/admin-frame.ts', 'import-statement');
    delete stats.outputs['feature.js'];
    assert.deepEqual(checkInitial(stats), ['missing chunk or source inputs: feature.js']);
    delete stats.outputs['shared.js'].inputs;
    assert.deepEqual(checkInitial(stats), ['missing chunk or source inputs: shared.js']);
  });
});
