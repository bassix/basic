import { type AdminNavigationEntry } from '@basic/api';
import { defineLocales, SUPPORTED_LOCALES } from '@basic/i18n';

import { navigationChange, navigationDrop, navigationModel } from './navigation-data';

const row = (id: string, parentId: string | null, sortOrder = 0): AdminNavigationEntry => ({
  id,
  parentId,
  sortOrder,
  depth: parentId === null ? 0 : 1,
  labels: { en: id },
  target: { type: 'page', value: 'blog' },
  visible: true,
  newTab: false,
});
const entries = [
  row('home', null),
  row('blog', null, 1),
  row('child', 'blog'),
  row('grandchild', 'child'),
  row('contact', null, 2),
];

it.each([
  ['contact', 'home', 'before', { parentId: null, beforeId: 'home' }],
  ['home', 'blog', 'after', { parentId: null, beforeId: 'contact' }],
  ['home', 'contact', 'after', { parentId: null, beforeId: null }],
  ['contact', 'blog', 'inside', { parentId: 'blog', beforeId: null }],
  ['child', 'home', 'before', { parentId: null, beforeId: 'home' }],
  ['child', 'contact', 'inside', { parentId: 'contact', beforeId: null }],
] as const)('moves %s %s (%s) without losing its tree identity', (source, anchor, zone, target) => {
  expect(navigationDrop(entries, source, anchor, zone)).toEqual({
    anchorId: anchor,
    zone,
    ...target,
  });
});
it.each(['before', 'inside', 'after'] as const)('does not offer a subtree to itself (%s)', zone => {
  expect(navigationDrop(entries, 'blog', 'grandchild', zone)).toBeNull();
  expect(navigationDrop(entries, 'blog', 'blog', zone)).toBeNull();
});

describe('navigation translation preservation (#2267)', () => {
  const initialLocales = [...SUPPORTED_LOCALES];

  afterEach(() => {
    defineLocales({ locales: initialLocales, defaultLocale: 'en' });
  });

  it('preserves stored translations for disabled languages when editing a build-out', () => {
    defineLocales({ locales: ['de', 'en', 'fr', 'nl', 'it'], defaultLocale: 'de' });

    const storedEntry: AdminNavigationEntry = {
      id: 'blog-entry',
      parentId: null,
      sortOrder: 1,
      depth: 0,
      labels: {
        en: 'Blog',
        de: 'Blog',
        pl: 'Blog',
        fr: 'Blog',
        es: 'Blog',
        nl: 'Blog',
        it: 'Blog',
      },
      target: { type: 'page', value: 'blog' },
      visible: true,
      newTab: false,
    };

    const model = navigationModel(storedEntry);
    expect(model.labels).toEqual({
      en: 'Blog',
      de: 'Blog',
      pl: 'Blog',
      fr: 'Blog',
      es: 'Blog',
      nl: 'Blog',
      it: 'Blog',
    });

    const updatedModel = {
      ...model,
      labels: {
        ...model.labels,
        de: 'News',
      },
    };

    const change = navigationChange(updatedModel, 1);
    expect(change.labels).toEqual({
      en: 'Blog',
      de: 'News',
      pl: 'Blog',
      fr: 'Blog',
      es: 'Blog',
      nl: 'Blog',
      it: 'Blog',
    });
  });

  it('initializes empty strings for all supported locales when creating a new entry', () => {
    defineLocales({ locales: ['de', 'en', 'fr'], defaultLocale: 'de' });
    const model = navigationModel(null);
    expect(model.labels).toEqual({
      de: '',
      en: '',
      fr: '',
    });
  });
});
