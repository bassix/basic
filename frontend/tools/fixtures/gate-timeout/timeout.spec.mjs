import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { request } from '@playwright/test';

import { test } from '../../../e2e/gate/test';
import { withGateAccount, withGateMediaPublication, withTermsRestore } from '../../../e2e/gate/fixtures';

const BODY_DEADLINE_MS = 1;

for (const mode of ['ready', 'processing']) {
  test('owned resources survive the body deadline: ' + mode, async ({ gateCleanup }) => {
    const removed = [];
    let terms = 1;
    let trashed = false;
    let state = { revision: 1, items: [], pages: [] };
    let elapsed = 0;
    const started = performance.now();
    const clock = {
      now: () => started + elapsed,
      pause: async milliseconds => { elapsed += milliseconds; },
    };
    const response = (body, code = 200) => ({ status: () => code, json: async () => body });
    gateCleanup(() => {
      assert.equal(test.info().status, 'timedOut');
      writeFileSync(process.env.GATE_TIMEOUT_MARKER + mode + '.json', JSON.stringify({
        removed, state, terms, remaining: gateCleanup.deadline() - performance.now(),
      }));
    });
    await withGateAccount('ROLE_ADMIN', {
      create: () => 'Synthetic-password',
      assign: () => {},
      read: () => [{ status: 'active', profiles: '["ROLE_ADMIN"]' }],
      remove: () => { removed.push('account'); },
    }, async () => {
      const context = await request.newContext();
      gateCleanup(async () => {
        await context.dispose();
        removed.push('context');
      });
      await withTermsRestore({
        read: () => terms,
        write: value => {
          terms = value;
          removed.push('terms');
        },
      }, () => withGateMediaPublication({
        get: async (url, options) => {
          assert.ok(options?.timeout > 0 && options.timeout <= 5000);
          if (url.endsWith('/pages')) return response(state);
          if (url.endsWith('/usages')) return response({ items: [], revision: 'fresh' });
          return response({ id: 'asset', version: trashed ? 2 : 1, status: mode, trashed });
        },
        post: async (url, options) => {
          assert.ok(options?.timeout > 0 && options.timeout <= 5000);
          assert.ok(url.endsWith('/media/asset/trash'));
          trashed = true;
          return response({});
        },
        delete: async (url, options) => {
          assert.ok(options?.timeout > 0 && options.timeout <= 5000);
          if (url.endsWith('/pages/entry')) {
            removed.push('entry');
            state = { revision: 3, items: [], pages: [] };
          } else if (url.endsWith('/blog/posts/content')) removed.push('content');
          else removed.push('asset');
          return response({}, 204);
        },
      }, 'http://admin.invalid', 'http://public.invalid', 'Owned', async owned => {
        terms = 0;
        owned.assetId = 'asset';
        state = { revision: 2, items: [{ id: 'entry', labels: { en: 'Owned' } }],
          pages: [{ id: 'placed', ownerId: 'entry', contentId: 'content', members: [] }] };
        // Arm the intentional timeout only after every resource and finalizer exists.
        test.info().setTimeout(BODY_DEADLINE_MS);
        await new Promise(() => {});
      }, clock, gateCleanup), gateCleanup);
    }, gateCleanup);
  });
}
