import assert from 'node:assert/strict';
import { it } from 'node:test';

import { gotoHydrated, waitForHydration } from '../e2e/helpers/browser.ts';

function pageWithPendingHydration() {
  const started = Promise.withResolvers();
  const hydrated = Promise.withResolvers();
  const visits = [];
  const response = { status: () => 200 };
  const page = {
    goto: async path => {
      visits.push(path);
      return response;
    },
    evaluate: () => {
      started.resolve();
      return hydrated.promise;
    },
  };
  return { page, visits, response, started: started.promise, hydrated };
}

it('waits for the active page after a link without opening another document', async () => {
  const { page, visits, started, hydrated } = pageWithPendingHydration();
  let finished = false;
  const waiting = waitForHydration(page).then(() => {
    finished = true;
  });
  await started;
  assert.equal(finished, false);
  hydrated.resolve(true);
  await waiting;
  assert.equal(finished, true);
  assert.deepEqual(visits, []);
});

it('returns the navigation response only after the new page is active', async () => {
  const { page, visits, response, started, hydrated } = pageWithPendingHydration();
  let finished = false;
  const navigation = gotoHydrated(page, '/en').then(result => {
    finished = true;
    return result;
  });
  await started;
  assert.equal(finished, false);
  assert.deepEqual(visits, ['/en']);
  hydrated.resolve(true);
  assert.equal(await navigation, response);
  assert.equal(finished, true);
});
