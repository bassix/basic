import { recipientReturnState } from './campaign-recipients-history';

const VALID = {
  entry: 'campaign',
  campaignId: 'campaign-1',
  accountId: 'one',
  sessionKey: 'session-one',
  page: 9,
  size: 25,
  search: 'reader@example.org',
  sending: 'failed',
  report: 'any',
};
it('rebuilds only validated return fields, never recipient data', () => {
  expect(
    recipientReturnState({
      ...VALID,
      items: [{ address: 'private@example.org' }],
      navigationId: 7,
    }),
  ).toEqual(VALID);
});
it('accepts the server page bound of 100000', () => {
  expect(recipientReturnState({ ...VALID, page: 100000 })).toEqual({ ...VALID, page: 100000 });
});
it.each([
  ['entry', 'mail'],
  ['campaignId', '../private'],
  ['accountId', ''],
  ['sessionKey', ''],
  ['page', 0],
  ['page', 1.5],
  ['page', 100001],
  ['page', 1000000],
  ['size', 100],
  ['size', '25'],
  ['search', 'x'.repeat(121)],
  ['search', 'reader\n'],
  ['search', 'reader\u200baddress'],
  ['sending', 'accepted'],
  ['report', 'other'],
])('rejects invalid %s=%s before a parent opens anything', (key, value) => {
  expect(recipientReturnState({ ...VALID, [key]: value })).toBeNull();
});
