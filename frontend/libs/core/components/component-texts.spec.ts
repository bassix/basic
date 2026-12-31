import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { SUPPORTED_LOCALES } from '@basic/i18n';

const dir = join(__dirname, '..', 'i18n');

function templates(path: string): string[] {
  return readdirSync(path, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory()
      ? templates(join(path, entry.name))
      : entry.name.endsWith('.html')
        ? [readFileSync(join(path, entry.name), 'utf8')]
        : [],
  );
}

function lookup(catalogue: unknown, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      catalogue,
    );
}

/** Every text and aria-label that a component template names with a literal key exists in all seven languages. */
describe('component texts', () => {
  const keys = [
    ...new Set(
      templates(__dirname).flatMap(html =>
        [...html.matchAll(/'([A-Za-z]+(?:\.[A-Za-z]+)+)'\s*\|\s*transloco/g)].map(
          match => match[1] ?? '',
        ),
      ),
    ),
  ].filter(key => !key.startsWith('styleguide.'));

  it('finds the keys of the components of this library', () => {
    expect(keys).toEqual(
      expect.arrayContaining([
        'button.loading',
        'link.external',
        'search.clear',
        'search.submit',
        'theme.label',
      ]),
    );
  });

  it.each(SUPPORTED_LOCALES)('%s has every key as a non-empty text', locale => {
    const catalogue: unknown = JSON.parse(readFileSync(join(dir, locale, 'core.json'), 'utf8'));

    for (const key of keys) {
      const text = lookup(catalogue, key);

      expect({ key, filled: typeof text === 'string' && text.trim().length > 0 }).toEqual({
        key,
        filled: true,
      });
    }
  });
  it.each(SUPPORTED_LOCALES)('%s names the dragged item in both Structure and Media', locale => {
    const core: unknown = JSON.parse(readFileSync(join(dir, locale, 'core.json'), 'utf8'));
    const admin: unknown = JSON.parse(readFileSync(join(dir, locale, 'admin.json'), 'utf8'));
    const label = lookup(core, 'media.folderMove.drag');
    expect(label).toContain('{{name}}');
    expect(lookup(admin, 'navigation.drag')).toBe(label);
  });

  it.each(['button.loading', 'link.external', 'search.clear'])(
    '%s is translated: no language other than English repeats the English text',
    key => {
      const english = lookup(JSON.parse(readFileSync(join(dir, 'en', 'core.json'), 'utf8')), key);

      for (const locale of SUPPORTED_LOCALES.filter(item => item !== 'en')) {
        const text = lookup(JSON.parse(readFileSync(join(dir, locale, 'core.json'), 'utf8')), key);

        expect({ locale, copy: text === english }).toEqual({ locale, copy: false });
      }
    },
  );
});

it.each(SUPPORTED_LOCALES)('%s supplies the v4 page creation and listing vocabulary', locale => {
  const catalogue: unknown = JSON.parse(readFileSync(join(dir, locale, 'admin.json'), 'utf8'));
  for (const key of [
    'page.list.create.title',
    'page.list.create.copy',
    'page.list.create.duplicate',
    'page.list.create.source',
    'page.list.create.copyHint',
    'page.list.create.shared',
    'page.list.create.own',
    'page.list.create.changed',
    'page.list.create.unknown',
    'page.list.create.copied',
    'page.list.create.failed',
    'page.list.create.pageHint',
    'page.list.create.postHint',
    'page.list.create.listingHint',
    'page.list.create.submit',
    'page.type.listing',
    'pages.listingType',
    'pages.listing.blog',
    'pages.listing.news',
  ]) {
    const text = lookup(catalogue, key);
    expect({ key, filled: typeof text === 'string' && text.trim().length > 0 }).toEqual({
      key,
      filled: true,
    });
  }
});

it.each(SUPPORTED_LOCALES)('%s supplies the shared trash lifecycle vocabulary', locale => {
  const catalogue: unknown = JSON.parse(readFileSync(join(dir, locale, 'admin.json'), 'utf8'));
  for (const key of [
    'label',
    'count',
    'move',
    'restore',
    'purge',
    'confirmMoveTitle',
    'confirmMove',
    'confirmPurgeTitle',
    'confirmPurge',
    'confirmBulkPurge',
    'moved',
    'restored',
    'purged',
    'failed',
    'readOnly',
  ]) {
    const text = lookup(catalogue, 'blog.trash.' + key);
    expect({ key, filled: typeof text === 'string' && text.trim().length > 0 }).toEqual({
      key,
      filled: true,
    });
  }
});

it.each(SUPPORTED_LOCALES)(
  '%s supplies the shared campaign vocabulary without legacy reasons',
  locale => {
    const mail: unknown = JSON.parse(readFileSync(join(dir, locale, 'mail.json'), 'utf8'));
    const english: unknown = JSON.parse(readFileSync(join(dir, 'en', 'mail.json'), 'utf8'));
    const keys = Object.keys(lookup(english, 'campaignRecipients') as Record<string, string>);
    const copy = lookup(mail, 'campaignRecipients') as Record<string, string>;
    expect(Object.keys(copy)).toEqual(keys);
    for (const key of keys) expect(copy[key]?.trim().length).toBeGreaterThan(0);
    const admin: unknown = JSON.parse(readFileSync(join(dir, locale, 'admin.json'), 'utf8'));
    expect(lookup(admin, 'campaign.failureReason')).toBeUndefined();
  },
);

it.each(SUPPORTED_LOCALES)(
  '%s supplies the Media library lifecycle and refusal vocabulary',
  locale => {
    const catalogue: unknown = JSON.parse(readFileSync(join(dir, locale, 'core.json'), 'utf8'));
    for (const key of [
      'view',
      'normal',
      'label',
      'count',
      'move',
      'restore',
      'purge',
      'confirmTrash',
      'confirmRestore',
      'confirmPurge',
      'empty',
      'emptyHelp',
    ]) {
      const value = lookup(catalogue, 'media.trash.' + key);
      expect({ key, filled: typeof value === 'string' && value.trim().length > 0 }).toEqual({
        key,
        filled: true,
      });
    }
    expect(typeof lookup(catalogue, 'media.bulk.code.state_conflict')).toBe('string');
  },
);
