import { publicationReferences } from './publication-references';

const reference = {
  id: '00000000-0000-4000-8000-000000000101',
  version: 4,
  state: 'releasable',
  usedIn: [{ place: 'text', locale: 'en' }],
  asset: null,
};

it('normalises only the documented inventory and rejects malformed or duplicated references', () => {
  expect(publicationReferences([{ ...reference, privatePath: 'canary-private-path' }])).toEqual([
    reference,
  ]);
  for (const rows of [
    undefined,
    null,
    {},
    [{ ...reference, state: 'private-diagnostic' }],
    [{ ...reference, usedIn: [{ place: 'text', locale: 'xx' }] }],
    [reference, reference],
    Array.from({ length: 201 }, () => reference),
  ]) {
    expect(publicationReferences(rows)).toBeUndefined();
  }
  expect(publicationReferences([])).toEqual([]);
});
