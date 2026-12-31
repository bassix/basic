import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type ManagedListingTag } from '@basic/api';
import { KNOWN_LOCALES, type Locale } from '@basic/i18n';

import { filterTopics, moreTopicsLabelKey, orderedTopics } from './managed-topics';

const tags: ManagedListingTag[] = Array.from({ length: 200 }, (_, index) => ({
  id: String(index),
  name: `Topic ${index}`,
  slug: `topic-${index}`,
  count: 200 - index,
  href: `/en/blog/tag/topic-${index}`,
}));

it('bounds both filter rows, preserving order and retaining a current topic outside the limit', () => {
  expect(filterTopics(tags, null, 6)).toEqual(tags.slice(0, 6));
  expect(filterTopics(tags, tags[1] ?? null, 12)).toEqual(tags.slice(0, 12));
  expect(filterTopics(tags, tags[199] ?? null, 6)).toEqual([...tags.slice(0, 5), tags[199]]);
  expect(filterTopics(tags, tags[199] ?? null, 12)).toEqual([...tags.slice(0, 11), tags[199]]);
  expect(
    filterTopics(
      tags,
      {
        id: 'category',
        name: 'Category',
        slug: 'category',
        count: 99,
        href: '/en/blog/category/category',
      },
      6,
    ),
  ).toEqual(tags.slice(0, 6));
});

it('orders article topics by localized name, and teaser topics with the current topic first without mutating data', () => {
  const topics = [tags[2], tags[0], tags[1]].filter(
    (tag): tag is ManagedListingTag => tag !== undefined,
  );
  expect(orderedTopics(topics, 'en').map(tag => tag.id)).toEqual(['0', '1', '2']);
  expect(orderedTopics(topics, 'en', '2').map(tag => tag.id)).toEqual(['2', '0', '1']);
  expect(topics.map(tag => tag.id)).toEqual(['2', '0', '1']);
});

const singular: Readonly<Record<Locale, string>> = {
  en: 'and 1 more topic',
  de: 'und 1 weiteres Thema',
  pl: 'i jeszcze 1 temat',
  fr: 'et 1 autre thème',
  es: 'y 1 tema más',
  nl: 'en nog 1 onderwerp',
  it: 'e 1 altro argomento',
};

it.each(KNOWN_LOCALES)(
  '%s supplies every topic-count form and selects the singular for 1',
  locale => {
    const catalogue = JSON.parse(
      readFileSync(join(__dirname, '../../../i18n', locale, 'core.json'), 'utf8'),
    ) as { blog: { moreTopicsLabel: Record<string, string> } };
    const forms = catalogue.blog.moreTopicsLabel;
    const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
    expect(Object.keys(forms).sort()).toEqual([...categories].sort());
    for (const category of categories) expect(forms[category]?.trim().length).toBeGreaterThan(0);
    expect(moreTopicsLabelKey(1, locale)).toBe('blog.moreTopicsLabel.one');
    expect(forms['one']?.replace('{{count}}', '1')).toBe(singular[locale]);
  },
);
