import assert from 'node:assert/strict';
import { it } from 'node:test';

import CustomerReporter from './e2e-customer-reporter.mjs';

function journey(name, ...statuses) {
  return {
    location: { file: `native/customer-${name}.spec.ts`, line: 42 },
    results: statuses.map(status => ({ status })),
  };
}

function verdict(...tests) {
  const reporter = new CustomerReporter();
  reporter.onBegin({}, { allTests: () => tests });
  return reporter.onEnd();
}

const people = journey('people', 'passed');
const cookies = journey('cookies', 'passed');

it('accepts both files and future visitor journeys after normal retries', () => {
  assert.equal(verdict(people, cookies, journey('visitor', 'failed', 'passed')), undefined);
});

it('rejects missing files, legacy accounts, skips and unstarted journeys', t => {
  t.mock.method(console, 'error', () => undefined);
  for (const tests of [
    [],
    [people],
    [cookies],
    [people, cookies, journey('account', 'passed')],
    [people, cookies, journey('people', 'skipped')],
    [people, cookies, journey('visitor', 'skipped', 'passed')],
    [people, cookies, journey('visitor')],
    [people, cookies, journey('visitor', 'failed')],
  ]) {
    assert.deepEqual(verdict(...tests), { status: 'failed' });
  }
});
