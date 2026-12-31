import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SUPPORTED_LOCALES } from './locales';

const dir = join(__dirname, '..');
const FEATURES = join(__dirname, '..', '..', 'features');
// the route table of the admin app names the page titles (`adminPage`)
const ADMIN_APP = join(__dirname, '..', '..', '..', '..', 'apps', 'admin', 'src', 'app');

/** Dotted paths of every text in a catalogue, with a flag whether the text is filled. */
function texts(node: unknown, prefix = ''): [string, boolean][] {
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
    typeof value === 'object' && value !== null
      ? texts(value, `${prefix}${key}.`)
      : [[`${prefix}${key}`, typeof value === 'string' && value.trim().length > 0]],
  );
}

function catalogue(locale: string): [string, boolean][] {
  return texts(JSON.parse(readFileSync(join(dir, locale, 'admin.json'), 'utf8')));
}

/** Sources of the admin features (`libs/core/features/admin-*`) and of the admin app, without specs. */
function adminSources(): string[] {
  const features = readdirSync(FEATURES, {
    withFileTypes: true,
    recursive: true,
  }).filter(entry => /^(?:admin-|auth(?:\/|$))/.test(entry.parentPath.slice(FEATURES.length + 1)));

  const contexts = readdirSync(join(FEATURES, '..', 'contexts'), {
    withFileTypes: true,
    recursive: true,
  }).filter(
    entry =>
      entry.name === 'descriptor.ts' ||
      /\/contexts\/[^/]+\/(admin|shared)(\/|$)/.test(entry.parentPath),
  );
  return [...features, ...contexts, ...readdirSync(ADMIN_APP, { withFileTypes: true })]
    .filter(entry => /\.(?:html|ts)$/.test(entry.name) && !entry.name.endsWith('.spec.ts'))
    .map(entry => readFileSync(join(entry.parentPath, entry.name), 'utf8'));
}

/** Permission checks share the namespace, but their arguments are not displayed as text. */
function adminTextKeys(source: string): string[] {
  const textSource = source.replace(/\.can\s*\(\s*'admin\.[A-Za-z.]+'\s*\)/g, '');

  return [...textSource.matchAll(/'admin\.([A-Za-z]+(?:\.[A-Za-z]+)*)'/g)].map(
    match => match[1] ?? '',
  );
}

/** The `admin` namespace (R-32-03): one catalogue per language with the same keys, every text filled. */
describe('admin texts', () => {
  const english = catalogue('en').map(([key]) => key);

  it.each(SUPPORTED_LOCALES)('%s uses the same blog post label across admin views', locale => {
    const admin = JSON.parse(readFileSync(join(dir, locale, 'admin.json'), 'utf8')) as {
      dashboard: { kpi: { content: { posts: string } } };
      nav: { posts: string };
      pages: { area: { posts: string } };
    };

    expect(admin.dashboard.kpi.content.posts).toBe(admin.nav.posts);
    expect(admin.pages.area.posts).toBe(admin.nav.posts);
  });

  it.each(['fr', 'it', 'es', 'nl', 'pl'])('%s uses consistent scheduling labels', locale => {
    const admin = JSON.parse(readFileSync(join(dir, locale, 'admin.json'), 'utf8')) as {
      blog: { schedule: string; cancelSchedule: string };
      languageStrip: { action: { scheduled: string; draftFrom: { scheduled: string } } };
    };

    expect(admin.languageStrip.action.scheduled).toBe(admin.blog.schedule);
    expect(admin.languageStrip.action.draftFrom.scheduled).toBe(admin.blog.cancelSchedule);
  });

  it.each(SUPPORTED_LOCALES)('%s has exactly the keys of English, all filled', locale => {
    const entries = catalogue(locale);

    expect(entries.map(([key]) => key)).toEqual(english);
    expect(entries.filter(([, filled]) => !filled)).toEqual([]);
  });

  it.each(SUPPORTED_LOCALES)(
    '%s names each subscriber refusal in both message mappings',
    locale => {
      const entries = catalogue(locale);
      for (const area of ['newsletter', 'campaign'])
        for (const code of ['known', 'erased', 'suppressed'])
          expect(entries).toContainEqual([`${area}.problem.${code}`, true]);
    },
  );

  it.each(["session.can('admin.access')", "this.session.can( 'admin.access' )"])(
    'ignores the permission in %s while retaining text keys',
    permission => {
      const source = `${permission}; {{ 'admin.user.menu' | transloco }}; title: 'admin.missing'`;

      expect(adminTextKeys(source)).toEqual(['user.menu', 'missing']);
    },
  );

  it('still checks access when it is used as a translation key', () => {
    expect(adminTextKeys("{{ 'admin.access' | transloco }}")).toEqual(['access']);
  });

  it.each(SUPPORTED_LOCALES)(
    '%s supplies the root count forms selected by its plural rules',
    locale => {
      const entries = new Map(catalogue(locale));
      for (const category of new Intl.PluralRules(locale).resolvedOptions().pluralCategories)
        for (const key of ['occupied', 'cleared', 'clearedPreserved'])
          expect(entries.get(`blog.roots.${key}.${category}`)).toBe(true);
    },
  );

  it('holds every admin key that an admin feature names', () => {
    const used = [...new Set(adminSources().flatMap(adminTextKeys))];

    expect(used.length).toBeGreaterThan(0);
    expect(used.filter(key => !english.includes(key) && !english.includes(`${key}.other`))).toEqual(
      [],
    );
  });

  it.each(SUPPORTED_LOCALES)('%s supplies every form of the contact count messages', locale => {
    const keys = catalogue(locale).map(([key]) => key);
    const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
    for (const category of categories) expect(keys).toContain(`pages.area.count.${category}`);
    for (const key of [
      'matchingCount',
      'bulk.spamTitle',
      'incoming.problem',
      'bulk.doneResult',
      'bulk.assignResult',
      'bulk.spamResult',
      'bulk.readResult',
    ]) {
      for (const category of categories) expect(keys).toContain(`contact.${key}.${category}`);
    }
  });

  it.each(SUPPORTED_LOCALES)('%s supplies dynamic shared selection vocabulary', locale => {
    const entries = new Map(catalogue(locale));
    expect(entries.get('selection.reason.ownAccount')).toBe(true);
    expect(entries.get('newsletter.bulk.unnamed')).toBe(true);
    for (const key of [
      'users.deactivate.bulkText',
      'lists.bulkDeleteText',
      'segments.bulkDeleteText',
      'blog.trash.empty',
      'contact.trashMoveWarning',
      'contact.trashRestoreWarning',
      'contact.trashPurgeWarning',
      'contact.trashCancelledReply',
    ])
      expect(entries.get(key)).toBe(true);
    expect(entries.has('newsletter.bulk.added')).toBe(false);
    expect(entries.has('newsletter.bulk.removed')).toBe(false);
    const source = JSON.parse(readFileSync(join(dir, locale, 'admin.json'), 'utf8')) as {
      selection: {
        [key: string]: unknown;
        counts: Record<string, Record<string, string>>;
      };
      users: { matching: Record<string, string> };
    };
    for (const category of new Intl.PluralRules(locale).resolvedOptions().pluralCategories) {
      expect(entries.get(`users.matching.${category}`)).toBe(true);
      expect(source.users.matching).toHaveProperty(category, expect.stringContaining('{{count}}'));
      for (const key of ['selected', 'confirmation']) {
        expect(entries.get(`selection.${key}.${category}`)).toBe(true);
        expect(source.selection[key]).toHaveProperty(
          category,
          expect.stringContaining('{{count}}'),
        );
      }
      expect(source.selection['confirmation']).toHaveProperty(
        category,
        expect.stringContaining('{{action}}'),
      );
    }
    expect(source.selection['result']).toContain('{{counts}}');
    expect(source.selection['nothingChanged']).toContain('{{counts}}');
    expect(entries.get('selection.emptyResult')).toBe(true);
    for (const outcome of [
      'changed',
      'unchanged',
      'skipped',
      'failed',
      'unknown',
      'queued',
      'done',
      'moved',
      'restored',
      'returned',
      'deleted',
      'published',
      'withdrawn',
      'deactivated',
      'reactivated',
      'approved',
      'unapproved',
      'spam',
      'notSpam',
      'unblocked',
    ]) {
      for (const category of new Intl.PluralRules(locale).resolvedOptions().pluralCategories) {
        expect(entries.get(`selection.counts.${outcome}.${category}`)).toBe(true);
        expect(source.selection.counts[outcome]?.[category]).toContain('{{count}}');
      }
    }
    for (const key of [
      'selection.row',
      'selection.unconfirmed',
      'contact.bulk.clear',
      'contact.bulk.partial.other',
    ])
      expect(entries.has(key)).toBe(false);
    const admin = JSON.parse(readFileSync(join(dir, locale, 'admin.json'), 'utf8')) as {
      blog: { trash: { confirmBulkPurge: string } };
    };
    expect(admin.blog.trash.confirmBulkPurge).toContain('{{count}}');
    expect(admin.blog.trash.confirmBulkPurge).not.toContain('{{title}}');
    for (const reason of [
      'unchanged',
      'skipped',
      'failed',
      'unknown',
      'forbidden',
      'conflict',
      'decision',
      'notReady',
      'missing',
    ])
      expect(entries.get(`selection.reason.${reason}`)).toBe(true);
    for (const key of ['selectPage', 'clear', 'result'])
      expect(entries.get(`selection.${key}`)).toBe(true);
  });
});
