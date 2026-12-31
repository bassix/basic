import { type AdminNavigationEntry, type StructureRoot } from '@basic/api';

import { parentOptions, positionOptions } from './placement-data';

const entry = (
  id: string,
  parentId: string | null,
  sortOrder: number,
  name: string,
): AdminNavigationEntry => ({
  id,
  parentId,
  sortOrder,
  depth: parentId === null ? 0 : 1,
  labels: { en: name },
  target: { type: 'group', value: '' },
  visible: true,
  newTab: false,
});
const root: StructureRoot = {
  key: 'nav:main',
  labels: { en: 'Header' },
  purpose: 'navigation',
  sortOrder: 0,
  reserved: true,
};
const entries = [
  entry('b', null, 2, 'Beta'),
  entry('a', null, 1, 'Alpha'),
  entry('c', 'a', 1, 'Child'),
];

describe('placement choices', () => {
  it('lists the top level first, then the tree in order with indentation', () => {
    expect(parentOptions(entries, root, 'en', 'top level').map(row => row.label)).toEqual([
      'Header (top level)',
      'Alpha',
      '– Child',
      'Beta',
    ]);
  });

  it('offers "as last" and the siblings under the chosen parent only', () => {
    expect(positionOptions(entries, '', 'en', 'As last', 'Before').map(row => row.label)).toEqual([
      'As last',
      'Before Alpha',
      'Before Beta',
    ]);
    expect(positionOptions(entries, 'a', 'en', 'As last', 'Before').map(row => row.value)).toEqual([
      '',
      'c',
    ]);
  });
});
