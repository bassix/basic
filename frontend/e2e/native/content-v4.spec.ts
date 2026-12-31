import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  type APIRequestContext,
  type APIResponse,
  expect,
  type Locator,
  type Page,
  type Request,
  type Route,
} from '@playwright/test';

import { type PageBlock } from '../../libs/core/contexts/content/api/admin/block-types';
import { type ContentListPage } from '../../libs/core/contexts/content/api/admin/content-administration';
import {
  type AdminLanguageStates,
  type LanguageStatus,
} from '../../libs/core/contexts/content/api/admin/content-languages';
import {
  type EditorContent,
  type EditorContentChange,
  type EditorPage,
  type EditorPageChange,
} from '../../libs/core/contexts/content/api/admin/editor-pages';
import { type PageActionItem } from '../../libs/core/contexts/content/api/admin/page-administration';
import {
  type PublishedContentPage,
  type PublishedPostCard,
} from '../../libs/core/contexts/content/api/content-pages';
import { type PublicationCheck } from '../../libs/core/contexts/content/api/publication-references';
import { type MediaAsset } from '../../libs/core/contexts/media/api/admin/media';
import { type SitePublic } from '../../libs/core/contexts/website/api/site';
import {
  isKnownLocale,
  KNOWN_LOCALES,
  LANGUAGE_NAMES,
  type Locale,
} from '../../libs/core/i18n/src';
import { contentFixtureLanguages } from '../../libs/core/testing/content-fixture-languages';
import { expectedRefusal, gotoHydrated, unwatched as test } from '../helpers/browser';
import {
  bulkAction,
  bulkBar,
  expectEntriesStay,
  expectSelected,
  LONGEST_WORDS,
  reachableActions,
  selectPage,
} from '../helpers/bulk-bar';
import { expectDeliveredPageStays } from '../helpers/delivered-page';
import { settled, watchRequests } from '../helpers/layout';
import { resetLimits, runConsole, sql } from '../helpers/native';
import {
  API,
  apiSession,
  createAdmin,
  enterFromWebsite,
  navigateIn,
  REAL_ADMIN,
  RUN,
  signIn,
  submitSignIn,
} from '../helpers/real-admin';
import { ENABLED_LOCALES } from '../helpers/site-languages';

// Keep the starter's three-language journeys, filling their roles only with enabled languages.
const enabled = ENABLED_LOCALES.filter(isKnownLocale);
const fixtureLocales = contentFixtureLanguages(enabled);
const primary: Locale =
  fixtureLocales[0] ??
  (() => {
    throw new Error('No enabled fixture language.');
  })();
const secondary: Locale = fixtureLocales[1] ?? primary;
const tertiary: Locale = fixtureLocales[2] ?? primary;
const publishedLocales = fixtureLocales.slice(0, 2);
const unplannedLocales = enabled.filter(locale => !fixtureLocales.includes(locale));
const referencesPath = '/' + primary + (primary === 'de' ? '/referenzen' : '/references');
const homePath = '/' + primary;
const publicTexts = JSON.parse(
  readFileSync(join(__dirname, '../../libs/core/i18n', primary, 'core.json'), 'utf8'),
) as {
  page: { children: string };
};
const englishLanguageName = (locale: Locale): string =>
  new Intl.DisplayNames(['en'], { type: 'language' }).of(locale) ?? locale;

test('category navigation options use the v4 structure roots after website sign-in', async ({
  page,
}) => {
  resetLimits();
  const account = createAdmin('category-navigation-roots');
  const obsolete: string[] = [];
  const missing: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/admin/navigation/roots')
      obsolete.push(request.url());
  });
  page.on('response', response => {
    if (response.status() === 404 && new URL(response.url()).pathname.startsWith('/api/admin/')) {
      missing.push(page.url() + ' -> ' + response.url());
    }
  });
  await enterFromWebsite(page);
  await submitSignIn(page, account);
  await navigateIn(page, 'Content', 'Posts');
  await page.locator('.page-header').getByRole('button', { name: 'Manage', exact: true }).click();
  const loaded = page.waitForResponse(
    response =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === '/api/admin/structure/roots',
  );
  await page.getByRole('menuitem', { name: 'Blog categories', exact: true }).click();
  const response = await loaded;
  expect(response.status()).toBe(200);
  const catalog = (await response.json()) as {
    items: { key: string; labels: Record<string, string> }[];
  };
  expect(catalog.items.length).toBeGreaterThan(0);
  const options = page.locator('bx-admin-blog-taxonomy bx-accordion-item');
  await options.locator('summary', { hasText: 'Navigation roots' }).click();
  await expect(options.locator('select')).toBeVisible();
  for (const root of catalog.items) {
    await expect(
      options.locator('option', {
        hasText: root.labels['en'] ?? Object.values(root.labels)[0] ?? '',
      }),
    ).toHaveAttribute('value', root.key);
  }
  await options.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === '/admin/content/structure');
  await expect(page.locator('bx-admin-navigation')).toBeVisible();
  await expect(page.locator('bx-admin-navigation bx-skeleton')).toHaveCount(0);
  expect(obsolete).toEqual([]);
  expect(missing).toEqual([]);
});

test('Structure links the footer to an existing page without copying its address', async ({
  page,
}) => {
  test.setTimeout(120_000);
  resetLimits();
  const account = createAdmin('footer-existing-page');
  const api = await apiSession(account);
  const root = '/api/admin/structure?root=nav:footer';
  let entry: string | undefined;
  try {
    const target = await read<PublishedContentPage>(api, '/api/pages' + referencesPath);
    await signIn(page, account);
    await navigateIn(page, 'Content', 'Structure');
    await page.getByLabel('Root', { exact: true }).selectOption('nav:footer');
    await page.getByRole('button', { name: 'Add entry', exact: true }).click();
    const form = page.locator('.entry-form');
    await form.getByLabel('Page type', { exact: true }).selectOption('link');
    await expect(form.getByLabel('Target type', { exact: true })).toHaveValue('managed');
    await form.getByLabel('Destination', { exact: true }).selectOption(target.id);
    const pending = page.waitForResponse(response => {
      const url = new URL(response.url());
      return (
        response.request().method() === 'POST' &&
        url.pathname === '/api/admin/structure' &&
        url.searchParams.get('root') === 'nav:footer'
      );
    });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const response = await pending;
    expect(response.status(), await response.text()).toBe(200);
    entry = ((await response.json()) as { selectedId: string }).selectedId;
    await page.goto(homePath);
    const link = page
      .getByRole('contentinfo')
      .getByRole('link', { name: target.title, exact: true });
    await expect(link).toHaveAttribute('href', referencesPath);
    await link.click();
    await expect(page).toHaveURL(url => url.pathname === referencesPath);
  } finally {
    if (entry) {
      const state = await read<{ revision: number; routesRevision: string }>(api, root);
      const removed = await api.delete(API + '/api/admin/structure/' + entry, {
        headers: { 'Content-Type': 'application/json' },
        params: {
          root: 'nav:footer',
          revision: state.revision,
          routesRevision: state.routesRevision,
          confirm: true,
        },
      });
      expect(removed.status()).toBe(204);
    }
    await api.dispose();
  }
});

test('v4 fixture home server-renders both contents in order and shares the second', async ({
  page,
  request,
}) => {
  const site = await read<{ home: { paths: Record<string, string> } }>(request, '/api/site');
  expect(site.home.paths[primary]).toBe(homePath);
  const response = await request.get(homePath);
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html.indexOf('<p>First home content.</p>')).toBeGreaterThanOrEqual(0);
  expect(html.indexOf('<p>Second shared content.</p>')).toBeGreaterThan(
    html.indexOf('<p>First home content.</p>'),
  );
  for (const path of [homePath, referencesPath]) {
    for (const value of ['2', '0', 'abc']) {
      const rendered = await request.get(path + '?page=' + value);
      expect(rendered.status(), path + '?page=' + value).toBe(200);
      const body = await rendered.text();
      expect(body).toContain('<p>Second shared content.</p>');
      if (path === homePath) expect(body).toContain('<p>First home content.</p>');
      const canonical = /<link\b[^>]*rel="canonical"[^>]*href="([^"]+)"/i.exec(body)?.[1];
      if (canonical === undefined) throw new Error('Missing canonical link for ' + path);
      expect(new URL(canonical).search).toBe('');
    }
  }
  await page.goto(homePath);
  await expect(page.locator('bx-blocks p')).toContainText([
    'First home content.',
    'Second shared content.',
  ]);
  await expect(
    page.getByRole('heading', { name: publicTexts.page.children, exact: true }),
  ).toBeVisible();
  await expect(page.locator(`bx-page-card a[href="${referencesPath}"]`)).toContainText(
    'References',
  );
  await expect(page.locator('bx-page-head time')).toHaveCount(0);
  await page.goto(referencesPath);
  await expect(page.locator('bx-breadcrumbs li')).toHaveText(['Home', 'References']);
  await expect(page.locator('bx-page-head time')).toHaveCount(0);
  await expect(page.locator('bx-blocks')).toContainText('Second shared content.');
  for (const locale of KNOWN_LOCALES) {
    expect((await request.get('/' + locale)).status(), locale).toBe(
      publishedLocales.includes(locale) ? 200 : 404,
    );
  }
});

// The opt-in content-v4 project needs the N1 app:content:fixture before the stack starts.
// N2 exercises private editing; N3 exercises explicit per-language publication.
const editor = (page: Page): Locator => page.locator('bx-admin-page-editor');
const content = (page: Page, name: string): Locator =>
  editor(page)
    .locator('bx-page-content-section')
    .filter({
      has: page.getByRole('heading', { level: 3, name, exact: true }),
    });

function blocks(body: string): readonly PageBlock[] {
  return [
    {
      id: randomUUID(),
      type: 'text',
      version: 1,
      shared: {},
      translations: { [primary]: { body } },
      omittedIn: [],
    },
  ];
}

function newContent(name: string, body: string): EditorContentChange {
  return { new: { name, type: 'section', blocks: blocks(body) } };
}

function newPage(title: string, contents: readonly EditorContentChange[]): EditorPageChange {
  return {
    type: 'page',
    entry: { root: 'nav:main', parentId: null, beforeId: null },
    translations: [
      {
        locale: primary,
        title,
        slug: title.toLowerCase().replaceAll(' ', '-'),
        slugAutomatic: false,
        excerpt: '',
        seoTitle: '',
        metaDescription: '',
        noindex: false,
        nofollow: false,
      },
    ],
    teaserMediaId: null,
    visibleFrom: null,
    visibleUntil: null,
    publishedAt: null,
    contents,
  };
}

function change(saved: EditorPage): EditorPageChange {
  return {
    version: saved.version,
    translations: saved.translations.map(row => ({
      locale: row.locale,
      title: row.title,
      slug: row.slug,
      slugAutomatic: row.slugAutomatic,
      excerpt: row.excerpt,
      seoTitle: row.seoTitle,
      metaDescription: row.metaDescription,
      noindex: row.noindex,
      nofollow: row.nofollow,
    })),
    teaserMediaId: saved.teaserMediaId,
    visibleFrom: saved.visibleFrom,
    visibleUntil: saved.visibleUntil,
    publishedAt: saved.publishedAt,
    ...(saved.type === 'post'
      ? { categoryIds: saved.categoryIds, tagIds: saved.tagIds, newTags: [] }
      : {}),
    contents: saved.contents.map(row => ({ contentId: row.contentId })),
  };
}

async function read<T>(api: APIRequestContext, path: string): Promise<T> {
  const response = await api.get(API + path);
  expect(response.status()).toBe(200);
  return response.json() as Promise<T>;
}

async function seed(
  api: APIRequestContext,
  title: string,
  rows: readonly EditorContentChange[],
): Promise<EditorPage> {
  const response = await api.post(API + '/api/admin/pages', { data: newPage(title, rows) });
  expect(response.status(), await response.text()).toBe(201);
  return response.json() as Promise<EditorPage>;
}

function observe(page: Page, conflictPath?: string, statuses = [409]): string[] {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    const url = message.location().url;
    // Callers assert these statuses and their effects on this exact endpoint below.
    const intendedConflict =
      conflictPath !== undefined &&
      new URL(url, REAL_ADMIN).pathname === conflictPath &&
      statuses.some(status =>
        text.startsWith('Failed to load resource: the server responded with a status of ' + status),
      );
    if (!intendedConflict && !expectedRefusal(text, url)) {
      errors.push(`${text} (${new URL(url, REAL_ADMIN).pathname})`);
    }
  });
  return errors;
}

function writes(page: Page): Request[] {
  const seen: Request[] = [];
  page.on('request', request => {
    if (
      /^(POST|PUT|PATCH|DELETE)$/.test(request.method()) &&
      /^\/api\/admin\/(?:pages|contents|structure)(?:\/|$)/.test(new URL(request.url()).pathname)
    ) {
      seen.push(request);
    }
  });
  return seen;
}

async function openEditor(page: Page, id: string): Promise<void> {
  await page.goto(REAL_ADMIN + 'content/pages/' + id);
  await expect(editor(page).locator('[data-title] input')).toBeVisible();
  await languageTab(page, primary);
}

async function openContent(page: Page, name: string): Promise<Locator> {
  const row = content(page, name);
  const toggle = row.locator('header button[aria-controls^="page-content-"]');
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await expect(row.getByRole('textbox', { name: 'Name', exact: true })).toBeVisible();
  return row;
}

async function addContent(page: Page, name: string, body: string): Promise<Locator> {
  const sections = editor(page).locator('bx-page-content-section');
  const before = await sections.count();
  await editor(page).getByRole('button', { name: 'New content', exact: true }).click();
  // The new section is added after the click; `last()` would still name the previous one before that.
  await expect(sections).toHaveCount(before + 1);
  const row = sections.last();
  await row.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
  await row.getByLabel('Block type', { exact: true }).selectOption('text');
  await row.getByRole('button', { name: 'Add block', exact: true }).click();
  await row.locator('textarea').fill(body);
  return content(page, name);
}

async function save(page: Page, id: string | null, label = 'Save'): Promise<EditorPage> {
  const path = '/api/admin/pages' + (id === null ? '' : '/' + id);
  const response = page.waitForResponse(
    answer =>
      new URL(answer.url()).pathname === path &&
      answer.request().method() === (id === null ? 'POST' : 'PUT'),
  );
  await editor(page).getByRole('button', { name: label, exact: true }).click();
  const answer = await response;
  expect(answer.status(), await answer.text()).toBe(id === null ? 201 : 200);
  const saved = (await answer.json()) as EditorPage;
  if (id === null) {
    await expect(page).toHaveURL(
      url => url.pathname === new URL('content/pages/' + saved.id, REAL_ADMIN).pathname,
    );
  }
  await expect(editor(page).locator('.save-status')).toContainText('No unsaved changes');
  return saved;
}

test('Duplicate from Pages opens a draft whose own text can change independently', async ({
  page,
}) => {
  resetLimits();
  const account = createAdmin('n2-page-duplicate');
  const api = await apiSession(account);
  const errors = observe(page);
  try {
    const title = 'Duplicate source ' + RUN;
    const shared = await seed(api, 'Other holder ' + RUN, [
      newContent('Contact details', 'Shared text.'),
    ]);
    const sharedId = shared.contents[0]?.contentId;
    if (!sharedId) throw new Error('Missing shared section');
    const original = await seed(api, title, [
      newContent('Introduction', 'Original text.'),
      { contentId: sharedId },
    ]);
    await signIn(page, account);
    await enterPages(page);
    await searchPages(page, title);
    const dialog = page.locator('[data-create-page] dialog[open]');
    await page.setViewportSize({ width: 390, height: 900 });
    for (const scheme of ['light', 'dark'] as const) {
      await page.context().addCookies([{ name: 'bx_scheme', value: scheme, url: REAL_ADMIN }]);
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-scheme', scheme);
      await rowAction(page, original, 'Duplicate');
      await expect(dialog).toContainText(title);
      await expect(dialog).toContainText('Independent copy · Introduction');
      await expect(dialog).toContainText('Shared with the original · Contact details');
      await expect(
        dialog.getByRole('button', { name: 'Create and edit', exact: true }),
      ).toBeEnabled();
      const fits = await dialog.evaluate(element =>
        [element, ...element.querySelectorAll('.scroll-region,footer')].every(
          node => node.scrollWidth <= node.clientWidth + 1,
        ),
      );
      expect(fits, scheme).toBe(true);
      if (scheme === 'light') {
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
      }
    }
    const created = page.waitForResponse(
      answer =>
        answer.request().method() === 'POST' &&
        new URL(answer.url()).pathname === '/api/admin/pages/' + original.id + '/copy',
    );
    await dialog.getByRole('button', { name: 'Create and edit', exact: true }).press('Enter');
    const response = await created;
    expect(response.status()).toBe(201);
    const draft = (await response.json()) as EditorPage;
    expect(draft.id).not.toBe(original.id);
    expect(draft.translations[0]?.path).not.toBe(original.translations[0]?.path);
    expect(draft.languages.find(row => row.locale === primary)?.state).toBe('draft');
    expect(draft.contents[1]?.contentId).toBe(sharedId);
    await expect(page).toHaveURL(
      url => url.pathname === new URL('content/pages/' + draft.id, REAL_ADMIN).pathname,
    );
    await languageTab(page, primary);
    await expect(editor(page).getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
      title +
        ' (' +
        {
          en: 'copy',
          de: 'Kopie',
          pl: 'kopia',
          es: 'copia',
          it: 'copia',
          nl: 'kopie',
          fr: 'copie',
        }[primary] +
        ')',
    );
    const section = await openContent(page, 'Introduction');
    await section.locator('textarea').fill('Only in the copy.');
    await save(page, draft.id);
    await page.reload();
    await languageTab(page, primary);
    await expect((await openContent(page, 'Introduction')).locator('textarea')).toHaveValue(
      'Only in the copy.',
    );
    await openEditor(page, original.id);
    await expect((await openContent(page, 'Introduction')).locator('textarea')).toHaveValue(
      'Original text.',
    );
    expect(errors).toEqual([]);
  } finally {
    await api.dispose();
  }
});

test('N2 Admin stages two new contents and a shared working copy, then saves its independent copy once', async ({
  page,
}) => {
  test.setTimeout(120_000);
  resetLimits();
  const account = createAdmin('n2-admin-copy');
  const api = await apiSession(account);
  const errors = observe(page);
  try {
    const publicBefore = await read<{ id: string }>(api, '/api/pages/' + primary + '/');
    const home = await read<EditorPage>(api, '/api/admin/pages/' + publicBefore.id);
    const sharedId = home.contents[1]?.contentId;
    if (!sharedId) throw new Error('N1 fixture requires its second shared content.');
    const original = await read<EditorContent>(api, '/api/admin/contents/' + sharedId);
    await signIn(page, account);
    const pending = writes(page);
    await navigateIn(page, 'Content', 'Structure');
    await page.getByRole('button', { name: 'New page', exact: true }).click();
    await page
      .locator('[data-create-page] dialog[open]')
      .getByRole('button', { name: 'Create and edit', exact: true })
      .click();
    await expect(page).toHaveURL(/\/admin\/content\/pages\/new(?:\?|$)/);
    await languageTab(page, primary);
    await editor(page)
      .getByRole('textbox', { name: 'Title', exact: true })
      .fill('N2 page ' + RUN);
    await addContent(page, 'First N2 content ' + RUN, 'First local draft.');
    await addContent(page, 'Second N2 content ' + RUN, 'Second local draft.');
    const site = await read<SitePublic>(api, '/api/site');
    await expect(editor(page).getByRole('tab')).toHaveCount(site.locales.length);
    await editor(page).getByRole('tab', { name: LANGUAGE_NAMES[secondary], exact: true }).click();
    await expect(editor(page).locator('.translation')).toHaveAttribute('lang', secondary);
    await editor(page)
      .getByRole('textbox', { name: 'Title', exact: true })
      .fill('N2 Seite ' + RUN);
    const firstGerman = await openContent(page, 'First N2 content ' + RUN);
    await firstGerman.locator('textarea').fill('Erster lokaler Entwurf.');
    await editor(page).getByRole('tab', { name: LANGUAGE_NAMES[primary], exact: true }).click();
    if (secondary === primary) {
      await editor(page)
        .getByRole('textbox', { name: 'Title', exact: true })
        .fill('N2 page ' + RUN);
      await firstGerman.locator('textarea').fill('First local draft.');
    }
    await expect(editor(page).locator('.translation')).toHaveAttribute('lang', primary);
    await expect(editor(page).getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
      'N2 page ' + RUN,
    );
    await expect(content(page, 'First N2 content ' + RUN).locator('textarea')).toHaveValue(
      'First local draft.',
    );
    await editor(page).getByRole('button', { name: 'Existing content', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'Choose an existing content', exact: true });
    await picker.getByRole('searchbox').fill(original.name);
    await picker.getByRole('searchbox').press('Enter');
    await picker
      .getByRole('button', { name: 'Add to page: ' + original.name, exact: true })
      .click();
    await expect(picker).not.toBeVisible();
    const shared = await openContent(page, original.name);
    await expect(shared.locator('bx-alert')).toContainText(
      'A change here applies on these pages too.',
    );
    await shared.locator('textarea').fill('Unsaved shared text retained in the copy.');
    await expect(editor(page).locator('.save-status')).toContainText(
      'Saving also changes 2 other pages:',
    );
    await expect(shared.locator('bx-alert')).toContainText('You changed this content.');
    await shared.locator('header button[aria-controls^="page-content-"]').click();
    await expect(shared.locator('textarea')).toHaveCount(0);
    await expect(shared.locator('bx-alert')).toContainText('You changed this content.');
    await shared.getByRole('button', { name: 'Make a copy for this page', exact: true }).click();
    const copied = await openContent(page, original.name + ' (copy)');
    await expect(copied.locator('textarea')).toHaveValue(
      'Unsaved shared text retained in the copy.',
    );
    await expect(editor(page).locator('.save-status')).not.toContainText('Saving also changes');
    expect(pending).toHaveLength(0);
    const saved = await save(page, null);
    expect(pending).toHaveLength(1);
    const payload = pending[0]?.postDataJSON() as EditorPageChange;
    expect(payload.contents).toMatchObject([
      {
        new: {
          name: 'First N2 content ' + RUN,
          blocks: [
            {
              type: 'text',
              translations: {
                ...(secondary !== primary
                  ? { [secondary]: { body: 'Erster lokaler Entwurf.' } }
                  : {}),
                [primary]: { body: 'First local draft.' },
              },
            },
          ],
        },
      },
      {
        new: {
          name: 'Second N2 content ' + RUN,
          blocks: [
            {
              type: 'text',
              translations: {
                [primary]: { body: 'Second local draft.' },
              },
            },
          ],
        },
      },
      {
        copyOf: sharedId,
        blocks: [
          {
            type: 'text',
            translations: {
              [primary]: { body: 'Unsaved shared text retained in the copy.' },
            },
          },
        ],
      },
    ]);
    expect(saved.contents).toHaveLength(3);
    expect(saved.contents.map(row => row.contentId)).not.toContain(sharedId);
    expect(await read<EditorContent>(api, '/api/admin/contents/' + sharedId)).toEqual(original);
    expect(await read<{ id: string }>(api, '/api/pages/' + primary + '/')).toEqual(publicBefore);
    await page.reload();
    await expect(editor(page).locator('bx-page-content-section h3')).toHaveText([
      'First N2 content ' + RUN,
      'Second N2 content ' + RUN,
      original.name + ' (copy)',
    ]);
    const persisted = await openContent(page, original.name + ' (copy)');
    await expect(persisted.locator('textarea')).toHaveValue(
      'Unsaved shared text retained in the copy.',
    );
    expect(errors).toEqual([]);
  } finally {
    await api.dispose();
  }
});

test('N2 Editorial retains every losing draft after a real shared-content conflict and reloads only that content', async ({
  page,
}) => {
  test.setTimeout(120_000);
  resetLimits();
  const account = createAdmin('n2-editorial-conflict');
  sql('UPDATE app_user SET profiles = ? WHERE email = ?', '["ROLE_EDITORIAL"]', account.email);
  // Browser and API log in separately: the winner is a second real authenticated session.
  const winner = await apiSession(account);
  try {
    const me = await read<{ contentModel: string; permissions: readonly string[] }>(
      winner,
      '/api/me',
    );
    expect(me.contentModel).toBe('v4');
    expect(me.permissions).toEqual(
      expect.arrayContaining(['structure.read', 'page.write', 'content.write']),
    );
    expect(me.permissions).not.toContain('structure.write');
    const original = await seed(winner, 'N2 conflict first ' + RUN, [
      newContent('Conflict shared ' + RUN, 'Baseline shared text.'),
    ]);
    const sharedId = original.contents[0]?.contentId;
    if (!sharedId) throw new Error('The conflict fixture requires a shared content.');
    const other = await seed(winner, 'N2 conflict second ' + RUN, [{ contentId: sharedId }]);
    const before = await read<EditorContent>(winner, '/api/admin/contents/' + sharedId);
    const errors = observe(page, '/api/admin/pages/' + original.id);
    await signIn(page, account);
    await openEditor(page, original.id);
    const pending = writes(page);
    await editor(page)
      .getByRole('textbox', { name: 'Title', exact: true })
      .fill('Losing local page title');
    const losing = await openContent(page, before.name);
    await losing.locator('textarea').fill('Losing local shared text.');
    const newName = 'Must not partially save ' + RUN;
    await addContent(page, newName, 'Losing new section text.');
    expect(pending).toHaveLength(0);
    const won = await winner.put(API + '/api/admin/pages/' + other.id, {
      data: {
        ...change(other),
        contents: [
          {
            contentId: sharedId,
            version: before.version,
            name: before.name,
            blocks: blocks('Winning other-session text.'),
          },
        ],
      },
    });
    expect(won.status(), await won.text()).toBe(200);
    const refused = page.waitForResponse(
      answer =>
        new URL(answer.url()).pathname === '/api/admin/pages/' + original.id &&
        answer.request().method() === 'PUT',
    );
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    const response = await refused;
    expect(response.status()).toBe(409);
    expect(await response.json()).toMatchObject({
      conflicts: [expect.objectContaining({ scope: 'content', contentId: sharedId })],
    });
    await expect(losing.locator('.conflict')).toContainText('Nothing was saved.');
    await expect(editor(page).getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
      'Losing local page title',
    );
    await expect(losing.locator('textarea')).toHaveValue('Losing local shared text.');
    await expect(content(page, newName).locator('textarea')).toHaveValue(
      'Losing new section text.',
    );
    expect(pending).toHaveLength(1);
    const server = await read<EditorPage>(winner, '/api/admin/pages/' + original.id);
    expect(server.version).toBe(original.version);
    expect(server.translations).toEqual(original.translations);
    expect(server.contents.map(row => row.contentId)).toEqual([sharedId]);
    const catalogue = await read<{ total: number }>(
      winner,
      '/api/admin/contents?search=' + encodeURIComponent(newName),
    );
    expect(catalogue.total).toBe(0);
    const winning = await read<EditorContent>(winner, '/api/admin/contents/' + sharedId);
    expect(winning.blocks[0]?.translations[primary]?.['body']).toBe('Winning other-session text.');
    await losing.getByRole('button', { name: 'Load current version', exact: true }).click();
    await expect(losing.locator('.conflict')).toHaveCount(0);
    await expect(losing.locator('textarea')).toHaveValue('Winning other-session text.');
    await expect(editor(page).getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
      'Losing local page title',
    );
    await expect(content(page, newName).locator('textarea')).toHaveValue(
      'Losing new section text.',
    );
    await expect(editor(page).locator('.save-status')).toContainText('Unsaved changes');
    expect(pending).toHaveLength(1);
    expect(errors).toEqual([]);
  } finally {
    await winner.dispose();
  }
});

test('N2 a pending page Save keeps the draft and releases explicit retry and reload controls', async ({
  page,
}) => {
  resetLimits();
  const account = createAdmin('n2-save-deadline');
  const api = await apiSession(account);
  const pending: Route[] = [];
  const path = '**/api/admin/pages/*';
  let stall = true;
  let attempts = 0;
  try {
    const saved = await seed(api, 'Deadline page ' + RUN, [
      newContent('Deadline content', 'Saved body.'),
    ]);
    await signIn(page, account);
    await openEditor(page, saved.id);
    const title = editor(page).locator('[data-title] input');
    await title.fill('Retained timeout title');
    await page.route(path, route => {
      if (route.request().method() !== 'PUT') return route.continue();
      attempts += 1;
      if (!stall) return route.continue();
      pending.push(route);
      return undefined;
    });
    await page.clock.install();
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => attempts).toBe(1);
    await page.clock.fastForward(30_000);
    const recovery = editor(page).locator('bx-admin-save-recovery');
    await expect(recovery.getByRole('alert')).toContainText('The save outcome is unknown.');
    await expect(title).toHaveValue('Retained timeout title');
    await expect(editor(page).locator('.save-status')).toContainText('Unsaved changes');
    await expect(editor(page).locator('[data-editor-error]')).toHaveCount(0);
    await expect(editor(page).getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
    expect(attempts).toBe(1);

    stall = false;
    const answer = page.waitForResponse(
      response =>
        new URL(response.url()).pathname === '/api/admin/pages/' + saved.id &&
        response.request().method() === 'PUT',
    );
    await recovery.getByRole('button', { name: 'Retry save', exact: true }).click();
    expect((await answer).status()).toBe(200);
    await expect(editor(page).locator('.save-status')).toContainText('No unsaved changes');
    expect(attempts).toBe(2);

    stall = true;
    await title.fill('Draft replaced only on reload');
    await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => attempts).toBe(3);
    await page.clock.fastForward(30_000);
    await expect(recovery.getByRole('alert')).toBeVisible();
    await recovery.getByRole('button', { name: 'Reload saved details', exact: true }).click();
    await expect(title).toHaveValue('Retained timeout title');
    await expect(editor(page).locator('.save-status')).toContainText('No unsaved changes');
    expect(attempts).toBe(3);
  } finally {
    for (const route of pending) await route.abort();
    await page.unroute(path);
    await page.clock.resume();
    await api.dispose();
  }
});

// Synthetic N3 pages have up to three complete drafts; other enabled languages are explicitly not planned.
async function multilingualPage(
  api: APIRequestContext,
  title: string,
  rows: readonly EditorContentChange[],
  extra: Partial<EditorPageChange> = {},
): Promise<EditorPage> {
  const body = newPage(title, rows);
  const translation = body.translations[0];
  if (!translation) throw new Error('The publication fixture requires a translation.');
  const response = await api.post(API + '/api/admin/pages', {
    data: {
      ...body,
      translations: fixtureLocales.map(locale => ({ ...translation, locale })),
      ...extra,
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  const saved = (await response.json()) as EditorPage;
  for (const locale of unplannedLocales) {
    await pageState(api, saved.id, locale, 'not_planned');
  }
  return saved;
}

function multilingualContent(name: string, body: string): EditorContentChange {
  return {
    new: {
      name,
      type: 'section',
      blocks: [
        {
          id: randomUUID(),
          type: 'text',
          version: 1,
          shared: {},
          omittedIn: [],
          translations: Object.fromEntries(
            fixtureLocales.map(locale => [
              locale,
              {
                body:
                  body +
                  (locale === primary
                    ? ' English.'
                    : locale === secondary
                      ? ' Deutsch.'
                      : ' Français.'),
              },
            ]),
          ),
        },
      ],
    },
  };
}

async function pageState(
  api: APIRequestContext,
  id: string,
  locale: Locale,
  to: LanguageStatus,
  publishAt?: string,
): Promise<void> {
  const path = '/api/admin/pages/' + id + '/languages';
  const states = await read<AdminLanguageStates>(api, path);
  const row = states.languages.find(item => item.locale === locale);
  if (!row) throw new Error('Missing fixture language: ' + locale);
  if (row.state === to) return;
  const answer = await api.post(API + path + '/' + locale + '/state', {
    data: {
      to,
      revision: row.version,
      ...(publishAt ? { publishAt } : {}),
      ...(to === 'published' || to === 'scheduled'
        ? { checkRevision: await checkRevision(api, id, locale) }
        : {}),
    },
  });
  expect(answer.status(), await answer.text()).toBe(200);
}

async function checkRevision(api: APIRequestContext, id: string, locale: Locale): Promise<string> {
  const check = await read<PublicationCheck>(
    api,
    '/api/admin/pages/' + id + '/publication-check?locale=' + locale,
  );
  const revision = check.checkRevisions?.[locale];
  if (revision === undefined)
    throw new Error('The publication check must bind the selected language.');
  expect(revision).toMatch(/^[a-f0-9]{64}$/);
  return revision;
}

function publishedPath(saved: EditorPage, locale: Locale): string {
  const translation = saved.translations.find(row => row.locale === locale);
  if (!translation) throw new Error('Missing fixture address: ' + locale);
  return translation.path ?? '/' + locale + '/' + translation.slug;
}

function languageRow(page: Page, locale: Locale): Locator {
  return editor(page)
    .locator('bx-language-strip li.row')
    .filter({ has: page.locator('.language[lang="' + locale + '"]') });
}

async function discovery(
  request: APIRequestContext,
  saved: EditorPage,
  locales: readonly Locale[],
): Promise<void> {
  const sitemap = await request.get(API + '/sitemap.xml');
  expect(sitemap.status()).toBe(200);
  const xml = await sitemap.text();
  for (const locale of KNOWN_LOCALES) {
    // Unplanned translations have no stored slug, but their attempted address must still be private.
    const path = saved.translations.some(row => row.locale === locale)
      ? publishedPath(saved, locale)
      : '/' + locale + '/' + saved.translations[0]?.slug;
    const response = await request.get(path);
    expect(response.status(), path).toBe(locales.includes(locale) ? 200 : 404);
    if (locales.includes(locale)) {
      const html = await response.text();
      const alternates = (html.match(/<link\b[^>]*>/g) ?? [])
        .filter(link => link.includes('rel="alternate"'))
        .flatMap(link => /hreflang="([^"]+)"/.exec(link)?.[1] ?? [])
        .filter(language => language !== 'x-default');
      expect(alternates.sort(), path + ': public alternates').toEqual([...locales].sort());
      expect(xml, path + ': sitemap entry').toContain(path + '</loc>');
    } else {
      expect(xml, path + ': no sitemap entry').not.toContain(path + '</loc>');
    }
  }
}

/** Fixture setup and the journey use separate windows of the unchanged cache-backed publication budget. */
function resetPublicationLimits(): void {
  resetLimits();
  runConsole('cache:pool:clear', 'cache.rate_limiter');
}

test('N3 publishes language snapshots and shared changes without publishing a saved draft', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  resetPublicationLimits();
  const account = createAdmin('n3-shared-publication');
  const api = await apiSession(account);
  const errors = observe(page);
  try {
    const sharedName = 'PRIVATE-N3-shared-label-' + RUN;
    const sample = await multilingualPage(api, 'N3 snapshot ' + RUN, [
      multilingualContent('PRIVATE-N3-first-' + RUN, 'First public section'),
      multilingualContent(sharedName, 'Shared original section'),
    ]);
    const sharedId = sample.contents[1]?.contentId;
    if (!sharedId) throw new Error('N3 needs its second shared content.');
    const other = await multilingualPage(api, 'N3 reference ' + RUN, [{ contentId: sharedId }]);
    const unrelated = await multilingualPage(api, 'N3 unrelated ' + RUN, [
      multilingualContent('PRIVATE-N3-unrelated-' + RUN, 'Unrelated public section'),
    ]);
    for (const saved of [sample, other, unrelated]) {
      for (const locale of publishedLocales) await pageState(api, saved.id, locale, 'published');
    }
    // The independently verified fixture reset clears the cache pool as well as DB-backed limits.
    resetPublicationLimits();
    const before = await read<unknown>(api, '/api/pages' + publishedPath(sample, primary));
    const otherBefore = await read<unknown>(api, '/api/pages' + publishedPath(other, primary));
    const unrelatedBefore = await read<unknown>(
      api,
      '/api/pages' + publishedPath(unrelated, primary),
    );
    await discovery(request, sample, publishedLocales);
    await signIn(page, account);
    await page.setViewportSize({ width: 390, height: 900 });
    await page.addInitScript(() => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('html{font-size:200% !important}');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    });
    await openEditor(page, sample.id);
    await expect(page.locator('html')).toHaveCSS('font-size', '32px');
    await expect(editor(page).locator('bx-language-strip li.row')).toHaveCount(enabled.length);
    for (const locale of publishedLocales)
      await expect(languageRow(page, locale)).toHaveAttribute('data-state', 'published');
    await expect(languageRow(page, tertiary)).toHaveAttribute(
      'data-state',
      fixtureLocales.length === 3 ? 'draft' : 'published',
    );
    for (const locale of unplannedLocales)
      await expect(languageRow(page, locale)).toHaveAttribute('data-state', 'not_planned');
    const pending = writes(page);
    const shared = await openContent(page, sharedName);
    await shared.locator('textarea').fill('Shared revised English snapshot.');
    await expect(
      languageRow(page, primary).getByRole('button', {
        name: 'Publish changes – ' + LANGUAGE_NAMES[primary],
        exact: true,
      }),
    ).toBeDisabled();
    expect(pending).toHaveLength(0);
    await save(page, sample.id, 'Save as draft');
    expect(pending).toHaveLength(1);
    expect(await read<unknown>(api, '/api/pages' + publishedPath(sample, primary))).toEqual(before);
    expect(await read<unknown>(api, '/api/pages' + publishedPath(other, primary))).toEqual(
      otherBefore,
    );
    await expect(shared).toContainText('Unpublished changes');
    await expect(editor(page).locator('.editor-toolbar')).toContainText('Unpublished changes');

    // One bounded reflow check of the real N3 inspector/action bar/dialog, outside the twelve-state matrix.
    const action = editor(page).getByRole('button', { name: 'Save and publish', exact: true });
    await action.click();
    const dialog = page.locator('bx-publish-dialog dialog[open]');
    await expect(dialog).toContainText(
      '"' + sample.translations[0]?.title + '" and its contents become public in',
    );
    await expect(dialog).toContainText(LANGUAGE_NAMES[primary]);
    await expect(dialog).toContainText(LANGUAGE_NAMES[secondary]);
    const warning = dialog.locator('bx-alert[tone="warning"]');
    await expect(warning).toContainText('This also updates 1 other page');
    await expect(warning).toContainText(sharedName);
    await expect(warning).toContainText(LANGUAGE_NAMES[primary]);
    await expect(warning).toContainText(LANGUAGE_NAMES[secondary]);
    await expect(warning).toContainText(other.translations[0]?.title ?? 'Missing reference title');
    await expect(warning).toContainText(
      'To change only this page, cancel and make a copy of the content.',
    );
    await expect(dialog.getByRole('button', { name: 'Publish', exact: true })).toBeInViewport();
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();
    const bounds = await editor(page).evaluate(host => ({
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      controls: [
        ...host.querySelectorAll(
          '.inspector button, .save-bar button, bx-publish-dialog dialog[open] button',
        ),
      ]
        .filter(node => node.getClientRects().length > 0)
        .map(node => {
          const rect = node.getBoundingClientRect();
          return { left: rect.left, right: rect.right, height: rect.height };
        }),
    }));
    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.width + 1);
    expect(bounds.controls.length).toBeGreaterThan(10);
    for (const control of bounds.controls) {
      expect(control.height).toBeGreaterThanOrEqual(40);
      expect(control.left).toBeGreaterThanOrEqual(-1);
      expect(control.right).toBeLessThanOrEqual(bounds.width + 1);
    }
    await test.info().attach('n3-publication-390-200', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(action).toBeFocused();
    expect(pending.filter(row => row.url().endsWith('/state'))).toHaveLength(0);
    expect(await read<unknown>(api, '/api/pages' + publishedPath(other, primary))).toEqual(
      otherBefore,
    );
    await action.click();
    await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(async () =>
        JSON.stringify(await read<unknown>(api, '/api/pages' + publishedPath(sample, primary))),
      )
      .toContain('Shared revised English snapshot.');
    expect(
      JSON.stringify(await read<unknown>(api, '/api/pages' + publishedPath(other, primary))),
    ).toContain('Shared revised English snapshot.');
    expect(await read<unknown>(api, '/api/pages' + publishedPath(unrelated, primary))).toEqual(
      unrelatedBefore,
    );
    const publicHtml = await request.get(publishedPath(sample, primary));
    const html = await publicHtml.text();
    expect(html).not.toContain(sharedName);
    expect(html.indexOf('First public section English.')).toBeGreaterThanOrEqual(0);
    expect(html.indexOf('Shared revised English snapshot.')).toBeGreaterThan(
      html.indexOf('First public section English.'),
    );
    const publicationWrites = pending.filter(row => new URL(row.url()).pathname.endsWith('/state'));
    expect(
      publicationWrites.map(row => new URL(row.url()).pathname.split('/').at(-2)).sort(),
    ).toEqual([...publishedLocales].sort());
    for (const write of publicationWrites)
      expect(write.postDataJSON()).toMatchObject({ to: 'published', revision: expect.any(Number) });

    if (fixtureLocales.length < 3) {
      await pageState(api, sample.id, tertiary, 'draft');
      await pageState(api, other.id, tertiary, 'draft');
      await page.reload();
      await expect(languageRow(page, tertiary)).toHaveAttribute('data-state', 'draft');
      await discovery(
        request,
        sample,
        publishedLocales.filter(locale => locale !== tertiary),
      );
    }
    await languageRow(page, tertiary)
      .getByRole('button', { name: 'Publish – ' + LANGUAGE_NAMES[tertiary], exact: true })
      .click();
    await expect(dialog).toContainText(LANGUAGE_NAMES[tertiary]);
    await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(languageRow(page, tertiary)).toHaveAttribute('data-state', 'published');
    await discovery(request, sample, fixtureLocales);
    expect((await request.get(publishedPath(other, tertiary))).status()).toBe(404);
    await languageRow(page, tertiary)
      .getByRole('button', { name: 'Unpublish – ' + LANGUAGE_NAMES[tertiary], exact: true })
      .click();
    const confirm = page.locator('bx-language-strip dialog[open]');
    const withdrawal = page.waitForResponse(
      answer =>
        new URL(answer.url()).pathname ===
          `/api/admin/pages/${sample.id}/languages/${tertiary}/state` &&
        answer.request().method() === 'POST',
    );
    await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
    const withdrawn = await withdrawal;
    expect(withdrawn.status(), await withdrawn.text()).toBe(200);
    const withdrawnStates = (await withdrawn.json()) as AdminLanguageStates;
    expect(withdrawnStates.languages.find(row => row.locale === tertiary)).toMatchObject({
      state: 'draft',
    });
    await expect(languageRow(page, tertiary)).toHaveAttribute('data-state', 'draft');
    await discovery(
      request,
      sample,
      publishedLocales.filter(locale => locale !== tertiary),
    );
    if (fixtureLocales.length < 3) await pageState(api, other.id, primary, 'published');
    expect(
      JSON.stringify(await read<unknown>(api, '/api/pages' + publishedPath(other, primary))),
    ).toContain('Shared revised English snapshot.');
    expect(errors).toEqual([]);
  } finally {
    await api.dispose();
  }
});

test('N3 schedules a language, refuses a past time and cancels without publishing it', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  resetPublicationLimits();
  const account = createAdmin('n3-schedule');
  const api = await apiSession(account);
  const errors = observe(page);
  try {
    const sample = await multilingualPage(api, 'N3 future ' + RUN, [
      multilingualContent('PRIVATE-N3-future-' + RUN, 'Scheduled body stays private'),
    ]);
    await signIn(page, account);
    await openEditor(page, sample.id);
    const initial = await read<AdminLanguageStates>(
      api,
      '/api/admin/pages/' + sample.id + '/languages',
    );
    const englishState = initial.languages.find(row => row.locale === primary);
    if (!englishState) throw new Error('The scheduling fixture needs English.');
    const past = await api.post(
      API + '/api/admin/pages/' + sample.id + '/languages/' + primary + '/state',
      {
        data: {
          to: 'scheduled',
          revision: englishState.version,
          publishAt: '2001-01-01T12:00:00Z',
          checkRevision: await checkRevision(api, sample.id, primary),
        },
      },
    );
    expect(past.status(), await past.text()).toBe(422);
    expect(
      await read<AdminLanguageStates>(api, '/api/admin/pages/' + sample.id + '/languages'),
    ).toEqual(initial);
    const pending = writes(page);
    const english = languageRow(page, primary);
    const schedule = english.getByRole('button', {
      name: 'Schedule – ' + LANGUAGE_NAMES[primary],
      exact: true,
    });
    await schedule.click();
    const confirm = page.locator('bx-language-strip dialog[open]');
    const time = confirm.getByLabel('Publication time', { exact: true });
    await time.fill('2001-01-01T12:00');
    await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(confirm).toContainText(
      'The publication time is in the past. Choose a date and time in the future.',
    );
    await expect(time).toBeFocused();
    expect(pending).toHaveLength(0);
    await time.fill('2099-06-15T12:00');
    await expect(time).toHaveValue('2099-06-15T12:00');
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(pending).toHaveLength(0);
    await expect(schedule).toBeFocused();
    await schedule.click();
    await time.fill('2099-06-15T12:00');
    await expect(time).toHaveValue('2099-06-15T12:00');
    await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
    const publishDialog = page.locator('bx-publish-dialog dialog[open]');
    await expect(publishDialog).toContainText(LANGUAGE_NAMES[primary]);
    await publishDialog.getByRole('button', { name: 'Schedule', exact: true }).click();
    await expect(english).toHaveAttribute('data-state', 'scheduled');
    expect((await request.get(publishedPath(sample, primary))).status()).toBe(404);
    await english
      .getByRole('button', { name: 'Cancel schedule – ' + LANGUAGE_NAMES[primary], exact: true })
      .click();
    await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(english).toHaveAttribute('data-state', 'draft');
    const states = await read<AdminLanguageStates>(
      api,
      '/api/admin/pages/' + sample.id + '/languages',
    );
    expect(states.languages.find(row => row.locale === primary)).toMatchObject({
      state: 'draft',
      publishAt: null,
    });
    expect((await request.get(publishedPath(sample, primary))).status()).toBe(404);
    expect(pending).toHaveLength(2);
    expect(pending[0]?.postDataJSON()).toMatchObject({
      to: 'scheduled',
      revision: expect.any(Number),
    });
    expect(pending[1]?.postDataJSON()).toMatchObject({ to: 'draft', revision: expect.any(Number) });
    expect(errors).toEqual([]);
  } finally {
    await api.dispose();
  }
});

interface GeometryState {
  readonly width: number;
  readonly scheme: 'light' | 'dark';
  readonly enlarged: boolean;
}

test('N2 editor keeps controls and working-copy warnings in bounds across twelve layout states', async ({
  page,
}) => {
  test.setTimeout(120_000);
  resetLimits();
  const account = createAdmin('n2-layout');
  const api = await apiSession(account);
  const errors = observe(page);
  watchRequests(page);
  // Each geometry state starts from the same persisted fixture, discarding only its previous local edit.
  page.on('dialog', dialog => {
    expect(dialog.type()).toBe('beforeunload');
    void dialog.accept();
  });
  try {
    const longName = 'Shared accessibility and international project information ' + RUN;
    const sample = await seed(api, 'N2 layout ' + RUN, [
      newContent(
        'First content with a long descriptive editor-only name ' + RUN,
        'First layout body.',
      ),
      newContent('Second content ' + RUN, 'Second layout body.'),
      newContent(longName, 'Shared layout body.'),
    ]);
    const sharedId = sample.contents[2]?.contentId;
    if (!sharedId) throw new Error('The layout fixture requires its third content.');
    await seed(api, 'N2 layout reference ' + RUN, [{ contentId: sharedId }]);
    await signIn(page, account);
    const pending = writes(page);
    const states: readonly GeometryState[] = [
      ...([390, 768, 1024, 1440, 3840] as const).flatMap(width =>
        (['light', 'dark'] as const).map(scheme => ({ width, scheme, enlarged: false })),
      ),
      { width: 390, scheme: 'light', enlarged: true },
      { width: 320, scheme: 'light', enlarged: true },
    ];
    for (const state of states) {
      const label = `${state.width}-${state.scheme}-${state.enlarged ? '200' : '100'}`;
      await test.step(label, async () => {
        await page.setViewportSize({ width: state.width, height: 900 });
        await page
          .context()
          .addCookies([{ name: 'bx_scheme', value: state.scheme, url: REAL_ADMIN }]);
        if (state.enlarged) {
          await page.addInitScript(() => {
            const sheet = new CSSStyleSheet();
            sheet.replaceSync('html{font-size:200% !important}');
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
          });
        }
        const german = state.width === 320 && state.enlarged;
        if (german) {
          await page.goto(REAL_ADMIN + 'editorial/pages/' + sample.id + '?lang=de');
          await expect(page).toHaveURL(REAL_ADMIN + 'content/pages/' + sample.id);
          await expect(editor(page).locator('[data-title] input')).toBeVisible();
          await editor(page)
            .getByRole('tab', { name: LANGUAGE_NAMES[secondary], exact: true })
            .click();
          await expect(editor(page).locator('.translation')).toHaveAttribute('lang', secondary);
          await expect(page.locator('html')).toHaveAttribute('lang', 'de');
        } else {
          await openEditor(page, sample.id);
        }
        await expect(page.locator('html')).toHaveAttribute('data-scheme', state.scheme);
        if (state.enlarged) await expect(page.locator('html')).toHaveCSS('font-size', '32px');
        if (german) {
          // Exercise the actual German page fields, not only the content sections below them.
          for (const heading of ['page-fields-heading', 'page-period-heading']) {
            const card = editor(page).locator(`section[aria-labelledby="${heading}"]`);
            await card.locator('h2').scrollIntoViewIfNeeded();
            await expect(card.locator('h2')).toBeInViewport();
            if (heading === 'page-fields-heading') {
              const excerpt = card.getByRole('textbox', { name: 'Kurzbeschreibung', exact: true });
              await excerpt.scrollIntoViewIfNeeded();
              await expect(excerpt).toBeInViewport();
            } else {
              await expect(card.locator('h2')).toHaveText('Veröffentlichung');
            }
            const textBounds = await card.evaluate(node => {
              const rect = node.getBoundingClientRect();
              const style = getComputedStyle(node);
              const left = rect.left + Number.parseFloat(style.paddingLeft);
              const right = rect.right - Number.parseFloat(style.paddingRight);
              const lines = [...node.querySelectorAll('label, legend, .heading, .hint, .address')]
                .filter(text => text.getClientRects().length > 0)
                .flatMap(text => {
                  const range = document.createRange();
                  range.selectNodeContents(text);
                  return [...range.getClientRects()].map(line => ({
                    text: text.textContent?.trim(),
                    left: line.left,
                    right: line.right,
                  }));
                });
              return { left, right, lines };
            });
            expect(textBounds.lines.length, heading + ': rendered text lines').toBeGreaterThan(0);
            for (const line of textBounds.lines) {
              expect(line.left, `${heading}: ${line.text} left`).toBeGreaterThanOrEqual(
                textBounds.left - 1,
              );
              expect(line.right, `${heading}: ${line.text} right`).toBeLessThanOrEqual(
                textBounds.right + 1,
              );
            }
            await test.info().attach(`editor-page-fields-${label}-${heading}`, {
              body: await page.screenshot(),
              contentType: 'image/png',
            });
          }
        }
        const firstName = sample.contents[0]?.name;
        if (!firstName) throw new Error('The layout fixture requires its first name.');
        await openContent(page, firstName);
        const shared = await openContent(page, longName);
        await shared.locator('textarea').fill('Working copy warning remains visible when closed.');
        await shared.locator('header button[aria-controls^="page-content-"]').click();
        await expect(shared.locator('bx-alert')).toContainText(
          german ? 'Sie haben diesen Inhalt geändert.' : 'You changed this content.',
        );
        await settled(page, { loadingStates: true, animationFrames: true });
        const geometry = await editor(page).evaluate(host => {
          const box = (
            node: Element,
          ): {
            left: number;
            right: number;
            top: number;
            bottom: number;
            width: number;
            height: number;
          } => {
            const rect = node.getBoundingClientRect();
            return {
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bottom: rect.bottom,
              width: rect.width,
              height: rect.height,
            };
          };
          const main = host.querySelector('.main-column');
          const inspector = host.querySelector('.inspector');
          if (!main || !inspector) throw new Error('Editor columns are missing.');
          return {
            coarse: matchMedia('(pointer: coarse)').matches,
            scale: Number.parseFloat(getComputedStyle(document.documentElement).fontSize) / 16,
            width: document.documentElement.clientWidth,
            scrollWidth: document.documentElement.scrollWidth,
            main: box(main),
            inspector: box(inspector),
            columnGap: Number.parseFloat(getComputedStyle(main.parentElement ?? host).columnGap),
            // Only controls that are rendered: a closed confirmation dialog inside a section has a header with a
            // Close button that has no box.
            controls: [
              ...host.querySelectorAll(
                'bx-page-content-section header button:not([role=menuitem]), .add-content button, .inspector bx-language-strip button, .save-bar button',
              ),
            ]
              .filter(node => node.getClientRects().length > 0)
              .map(node => ({
                name: node.getAttribute('aria-label') ?? node.textContent?.trim(),
                menu: node.closest('bx-menu-button') !== null,
                minimum: Number.parseFloat(getComputedStyle(node).minHeight),
                ...box(node),
              })),
          };
        });
        expect(geometry.scrollWidth, label + ': no horizontal page overflow').toBeLessThanOrEqual(
          geometry.width + 1,
        );
        expect(geometry.controls.length).toBeGreaterThanOrEqual(16);
        for (const control of geometry.controls) {
          expect(control.left, `${label}: ${control.name} left`).toBeGreaterThanOrEqual(-1);
          expect(control.right, `${label}: ${control.name} right`).toBeLessThanOrEqual(
            geometry.width + 1,
          );
          // Standard controls switch at lg. Menu triggers keep their own 40px desktop minimum.
          const touch = state.width < 1024 || geometry.coarse;
          const minimum = (touch ? 44 : control.menu ? 40 : 36) * geometry.scale;
          expect(control.minimum, `${label}: ${control.name} minimum`).toBeCloseTo(minimum, 1);
          // Wrapped labels may make the actual control taller.
          expect(control.height, `${label}: ${control.name} target`).toBeGreaterThanOrEqual(
            minimum,
          );
        }
        if (state.width >= 1440) {
          expect(geometry.inspector.left).toBeGreaterThan(geometry.main.right);
          expect(geometry.main.width).toBeCloseTo(
            2 * geometry.inspector.width + geometry.columnGap,
            0,
          );
        } else {
          expect(geometry.inspector.top).toBeGreaterThanOrEqual(geometry.main.bottom);
        }
        const saveButton = editor(page).getByRole('button', {
          name: german ? 'Speichern' : 'Save',
          exact: true,
        });
        await saveButton.focus();
        await expect(saveButton).toBeFocused();
        await expect(saveButton).toBeInViewport();
        expect(pending).toHaveLength(0);
        await test.info().attach('editor-geometry-' + label, {
          body: JSON.stringify(geometry, null, 2),
          contentType: 'application/json',
        });
        await test.info().attach('editor-layout-' + label, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        });
      });
    }
    expect(errors).toEqual([]);
  } finally {
    await api.dispose();
  }
});

// N4 uses N2/N3's authenticated setup and explicit publication; no fixture bypasses the page writer.
async function createInStructure(
  page: Page,
  type: 'post' | 'listing',
  parent?: string,
  listingType = 'blog',
): Promise<void> {
  await page.goto(REAL_ADMIN + 'content/structure');
  await page.getByRole('button', { name: 'New page', exact: true }).click();
  const dialog = page.locator('[data-create-page] dialog[open]');
  await dialog.getByLabel('Type', { exact: true }).selectOption(type);
  if (type === 'listing') {
    await expect(dialog.getByLabel('Section', { exact: true })).toHaveValue('blog');
    await dialog.getByLabel('Section', { exact: true }).selectOption(listingType);
  } else {
    if (!parent) throw new Error('A post needs its listing entry.');
    await dialog.getByLabel('Parent entry', { exact: true }).selectOption(parent);
  }
  await dialog.getByRole('button', { name: 'Create and edit', exact: true }).click();
  await expect(editor(page).locator('[data-title] input')).toBeVisible();
  await languageTab(page, primary);
}

async function publishInEditor(page: Page, locale: Locale): Promise<void> {
  await languageRow(page, locale)
    .getByRole('button', { name: 'Publish – ' + LANGUAGE_NAMES[locale], exact: true })
    .click();
  const dialog = page.locator('bx-publish-dialog dialog[open]');
  await dialog.getByRole('button', { name: /^Publish(?: with 1 image)?$/ }).click();
  await expect(languageRow(page, locale)).toHaveAttribute('data-state', 'published');
}

interface N4Term {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
}

async function seedTerm(api: APIRequestContext, kind: 'categories' | 'tags'): Promise<N4Term> {
  const unique = randomUUID().slice(0, 6);
  const name = 'N4 ' + kind + ' ' + RUN + ' ' + unique;
  const slug = 'n4-' + kind + '-' + RUN + '-' + unique;
  const response = await api.post(API + '/api/admin/blog/' + kind, {
    data: {
      translations: fixtureLocales.map(locale => ({ locale, name, slug })),
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  const saved = (await response.json()) as { id: string };
  return { id: saved.id, name, slug };
}

async function seedTeaser(api: APIRequestContext): Promise<MediaAsset> {
  const response = await api.post(API + '/api/admin/media', {
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
    multipart: {
      file: {
        name: 'n4-teaser-' + RUN + '.png',
        mimeType: 'image/png',
        buffer: readFileSync(join(__dirname, '../fixtures/lake.png')),
      },
    },
  });
  expect(response.status(), await response.text()).toBe(202);
  const queued = (await response.json()) as MediaAsset;
  await expect
    .poll(async () => (await read<MediaAsset>(api, '/api/admin/media/' + queued.id)).status, {
      timeout: 60_000,
    })
    .toBe('ready');
  const ready = await read<MediaAsset>(api, '/api/admin/media/' + queued.id);
  const updated = await api.patch(API + '/api/admin/media/' + ready.id, {
    headers: { 'Content-Type': 'application/merge-patch+json' },
    data: {
      version: ready.version,
      alt: Object.fromEntries(fixtureLocales.map(locale => [locale, 'N4 lake'])),
    },
  });
  expect(updated.status(), await updated.text()).toBe(200);
  return updated.json() as Promise<MediaAsset>;
}

/** Check the same identity and term counts in every channel, including absence and stale-cache revalidation. */
async function postChannels(
  request: APIRequestContext,
  listing: EditorPage,
  post: EditorPage,
  category: N4Term,
  tag: N4Term,
  visible: readonly Locale[],
  listingVisible: readonly Locale[] = visible,
): Promise<void> {
  const sitemap = await read<{ items: readonly { path: string }[] }>(request, '/api/sitemap');
  const xml = await request.get(API + '/sitemap.xml');
  expect(xml.status()).toBe(200);
  const sitemapXml = await xml.text();
  for (const locale of fixtureLocales) {
    const live = visible.includes(locale);
    const listed = listingVisible.includes(locale);
    const path = publishedPath(post, locale);
    const base = publishedPath(listing, locale);
    const posts = await read<{ items: readonly PublishedPostCard[]; total: number }>(
      request,
      '/api/posts?locale=' + locale + '&category=' + category.id,
    );
    expect(posts.items.map(item => item.id)).toEqual(live ? [post.id] : []);
    expect(posts.total).toBe(live ? 1 : 0);
    for (const [kind, term] of [
      ['categories', category],
      ['tags', tag],
    ] as const) {
      const terms = await read<{ items: readonly { id: string; count: number }[] }>(
        request,
        '/api/' + kind + '?locale=' + locale,
      );
      expect(terms.items.find(item => item.id === term.id)?.count ?? 0).toBe(live ? 1 : 0);
    }
    const listingResponse = await request.get(base);
    expect(listingResponse.status()).toBe(listed ? 200 : 404);
    if (listed) {
      const data = await read<PublishedContentPage>(request, '/api/pages' + base);
      expect(data.children?.map(item => item.id)).toEqual(live ? [post.id] : []);
    }
    for (const address of [path, base + '/category/' + category.slug, base + '/tag/' + tag.slug]) {
      const response = await request.get(address);
      expect(response.status(), address).toBe(live ? 200 : 404);
      if (live) expect(await response.text()).toContain(post.translations[0]?.title);
    }
    const feed = await request.get(
      API + '/api/feed?locale=' + locale + (listed ? '&listing=' + listing.id : ''),
    );
    expect(feed.status()).toBe(200);
    expect(feed.headers()['cache-control']).toContain('no-cache');
    const atom = await feed.text();
    expect(atom.includes('urn:uuid:' + post.id)).toBe(live);
    expect(sitemap.items.some(item => item.path === path)).toBe(live);
    expect(sitemapXml.includes(path + '</loc>')).toBe(live);
  }
  await discovery(request, post, visible);
}

test('N4 creates and publishes a bilingual News listing and post through the UI, then withdraws every channel', async ({
  browser,
  page,
  request,
}) => {
  test.setTimeout(180_000);
  resetPublicationLimits();
  const account = createAdmin('n4-journey');
  const api = await apiSession(account);
  const errors = observe(page);
  try {
    const category = await seedTerm(api, 'categories');
    const tag = await seedTerm(api, 'tags');
    const teaser = await seedTeaser(api);
    await signIn(page, account);
    await createInStructure(page, 'listing', undefined, 'news');
    await expect(editor(page).getByLabel('Section', { exact: true })).toHaveValue('News');
    await expect(editor(page).getByLabel('Section', { exact: true })).toHaveAttribute(
      'readonly',
      '',
    );
    for (const locale of fixtureLocales) {
      await editor(page).getByRole('tab', { name: LANGUAGE_NAMES[locale], exact: true }).click();
      await expect(editor(page).locator('.translation')).toHaveAttribute('lang', locale);
      await editor(page)
        .getByRole('textbox', { name: 'Title', exact: true })
        .fill('N4 Journal ' + RUN);
    }
    const listing = await save(page, null);
    expect(listing.listingType).toBe('news');
    for (const locale of publishedLocales) await publishInEditor(page, locale);
    await createInStructure(page, 'post', listing.entryId);
    const body = editor(page).locator('bx-page-content-section');
    await expect(body).toHaveCount(1);
    await body.getByRole('textbox', { name: 'Name', exact: true }).fill('PRIVATE-N4-body-' + RUN);
    for (const locale of fixtureLocales) {
      await editor(page).getByRole('tab', { name: LANGUAGE_NAMES[locale], exact: true }).click();
      await expect(editor(page).locator('.translation')).toHaveAttribute('lang', locale);
      await editor(page)
        .getByRole('textbox', { name: 'Title', exact: true })
        .fill('N4 Story ' + RUN);
      await editor(page)
        .getByRole('textbox', { name: 'Short description', exact: true })
        .fill('N4 teaser ' + locale);
      await body.locator('textarea').fill('N4 public body ' + locale + '.');
    }
    await editor(page).getByRole('tab', { name: LANGUAGE_NAMES[primary], exact: true }).click();
    await expect(editor(page).locator('.translation')).toHaveAttribute('lang', primary);
    await editor(page)
      .getByLabel('Publication date and time', { exact: true })
      .fill('2026-01-01T12:00');
    await editor(page)
      .getByRole('button', { name: 'Choose from the media library', exact: true })
      .click();
    await page
      .locator('bx-media-picker li[data-media-id="' + teaser.id + '"]')
      .getByRole('button', { name: 'Use image', exact: true })
      .click();
    await editor(page).locator('summary').filter({ hasText: 'Categories' }).click();
    await editor(page).getByRole('checkbox', { name: category.name, exact: true }).check();
    const input = editor(page).locator('bx-blog-tag-input input');
    await input.fill(tag.name);
    await editor(page).getByRole('option').filter({ hasText: tag.name }).first().click();
    const post = await save(page, null);
    expect(post.categoryIds).toEqual(['019a5ba0-0000-7000-8000-000000000001', category.id]);
    expect(post.tagIds).toEqual([tag.id]);
    expect(post.teaserMediaId).toBe(teaser.id);
    expect(post.publishedAt).not.toBeNull();
    for (const locale of publishedLocales) await publishInEditor(page, locale);
    await expect(languageRow(page, tertiary)).toHaveAttribute(
      'data-state',
      fixtureLocales.length === 3 ? 'draft' : 'published',
    );
    await postChannels(request, listing, post, category, tag, publishedLocales);
    const listingResponse = await gotoHydrated(page, publishedPath(listing, primary));
    expect(listingResponse?.status(), publishedPath(listing, primary)).toBe(200);
    await page
      .locator('.post-card')
      .getByRole('link', { name: 'N4 Story ' + RUN, exact: true })
      .click();
    await expect(page.locator('bx-blocks')).toContainText('N4 public body ' + primary + '.');
    await expect(page.getByRole('img', { name: 'N4 lake', exact: true })).toBeVisible();
    // the categories of the post, the default one first, and then its tag (issue 2634)
    await expect(page.locator('article footer .label')).toHaveText([
      'Blog',
      category.name,
      tag.name,
    ]);
    const jsonLd = await page.locator('script[type="application/ld+json"]').allTextContents();
    const article = jsonLd
      .map(value => JSON.parse(value) as Record<string, unknown>)
      .find(value => value['@type'] === 'BlogPosting');
    expect(article).toMatchObject({
      headline: 'N4 Story ' + RUN,
      description: 'N4 teaser ' + primary,
      datePublished: post.publishedAt,
    });
    expect(JSON.stringify(article)).toContain(category.name);
    expect(JSON.stringify(article)).not.toContain('PRIVATE-N4-body-');
    await test.step('Failing requests of the browser leave every delivered address as it is', async () => {
      const base = publishedPath(listing, primary);
      for (const path of [
        '/' + primary,
        base,
        publishedPath(post, primary),
        base + '/category/' + category.slug,
        base + '/tag/' + tag.slug,
      ])
        await expectDeliveredPageStays(browser, path);
    });
    // Existing public components, at all acceptance widths and in both schemes. The server does not know the width, so
    // one visit per address and scheme serves the three widths (issue 3053).
    for (const scheme of ['light', 'dark'] as const) {
      await page
        .context()
        .addCookies([{ name: 'bx_scheme', value: scheme, url: new URL(page.url()).origin }]);
      for (const path of [
        publishedPath(listing, primary),
        publishedPath(post, primary),
        publishedPath(listing, primary) + '/category/' + category.slug,
        publishedPath(listing, primary) + '/tag/' + tag.slug,
      ]) {
        await page.setViewportSize({ width: 390, height: 900 });
        const response = await gotoHydrated(page, path);
        expect(response?.status(), path).toBe(200);
        await expect(page.locator('html')).toHaveAttribute('data-scheme', scheme);
        for (const width of [390, 1024, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await expect
            .poll(
              () =>
                page.evaluate(
                  () =>
                    document.documentElement.scrollWidth <=
                    document.documentElement.clientWidth + 1,
                ),
              { message: `${path} fits ${width} px` },
            )
            .toBe(true);
        }
      }
    }
    resetPublicationLimits();
    if (fixtureLocales.length < 3) {
      await pageState(api, listing.id, tertiary, 'draft');
      await pageState(api, post.id, tertiary, 'draft');
      await postChannels(
        request,
        listing,
        post,
        category,
        tag,
        publishedLocales.filter(locale => locale !== tertiary),
      );
    }
    await openEditor(page, listing.id);
    await publishInEditor(page, tertiary);
    await test.step('Ctrl K opens the post from Posts in the v4 editor', async () => {
      await page.keyboard.press('ControlOrMeta+k');
      const box = page.getByRole('combobox', { name: 'Search or jump to…' });
      await expect(box).toBeFocused();
      await box.fill('Story ' + RUN);
      const option = page
        .getByRole('listbox')
        .getByRole('group', { name: 'Posts', exact: true })
        .getByRole('option', { name: /N4 Story/ });
      await expect(option).toBeVisible();
      await box.press('Home');
      await expect(option).toHaveAttribute('aria-selected', 'true');
      await box.press('Enter');
      await expect(page).toHaveURL(REAL_ADMIN + 'content/pages/' + post.id);
      await languageTab(page, primary);
      await expect(editor(page).locator('[data-title] input')).toHaveValue('N4 Story ' + RUN);
    });
    await publishInEditor(page, tertiary);
    await postChannels(request, listing, post, category, tag, fixtureLocales);
    const before = await request.get(
      API + '/api/posts?locale=' + tertiary + '&category=' + category.id,
    );
    const etag = before.headers()['etag'];
    if (!etag) throw new Error('Public collection must carry its ETag.');
    for (const locale of fixtureLocales) {
      await pageState(api, post.id, locale, 'draft');
    }
    await postChannels(request, listing, post, category, tag, [], fixtureLocales);
    // The stack has no test clock: prove that a future scheduled post stays absent without waiting.
    // Due-time promotion across all channels is asserted with MutableClock in PostListingApiTest.
    await pageState(api, post.id, tertiary, 'scheduled', '2099-06-15T12:00:00Z');
    await postChannels(request, listing, post, category, tag, [], fixtureLocales);
    await pageState(api, post.id, tertiary, 'draft');
    const revalidated = await request.get(
      API + '/api/posts?locale=' + tertiary + '&category=' + category.id,
      {
        headers: { 'If-None-Match': etag },
      },
    );
    expect(revalidated.status()).toBe(200);
    expect(errors).toEqual([]);
  } finally {
    await api.dispose();
  }
});

test('N4 listing page two has its own items and SEO links; the blog gate hides only posts and listings', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  resetPublicationLimits();
  const account = createAdmin('n4-paging');
  const api = await apiSession(account);
  const errors = observe(page);
  const modules = await read<readonly { id: string; active: boolean }[]>(api, '/api/admin/modules');
  const active = modules.find(row => row.id === 'blog')?.active;
  if (active === undefined) throw new Error('The stack must expose its existing Blog module.');
  const moduleState = async (value: boolean): Promise<void> => {
    const answer = await api.put(API + '/api/admin/modules/blog', {
      data: { active: value, confirmed: true },
    });
    expect(answer.status(), await answer.text()).toBe(200);
  };
  try {
    await moduleState(true);
    const listing = await multilingualPage(api, 'N4 Paged ' + RUN, [], {
      type: 'listing',
      listingType: 'blog',
      translations: newPage('Blog', []).translations.map(translation => ({
        ...translation,
        slug: 'n4-paged-' + RUN,
        slugAutomatic: false,
      })),
    });
    await pageState(api, listing.id, primary, 'published');
    const posts: EditorPage[] = [];
    for (let index = 1; index <= 41; index++) {
      if (index % 8 === 0) resetPublicationLimits();
      const answer = await api.post(API + '/api/admin/pages', {
        data: {
          ...newPage('N4 Item ' + RUN + '-' + index, [
            newContent('PRIVATE-N4-paging-' + index, 'Paged item ' + index),
          ]),
          type: 'post',
          entry: { root: listing.root, parentId: listing.entryId, beforeId: null },
          publishedAt: new Date(Date.UTC(2026, 0, Math.min(index, 39)))
            .toISOString()
            .replace('.000Z', 'Z'),
        },
      });
      expect(answer.status(), await answer.text()).toBe(201);
      const saved = (await answer.json()) as EditorPage;
      await pageState(api, saved.id, primary, 'published');
      posts.push(saved);
    }
    const equalIds = posts
      .slice(-3)
      .map(post => post.id)
      .sort()
      .reverse();
    for (const [index, id] of equalIds.entries()) {
      sql('UPDATE page SET updated_at = ? WHERE id = ?', `2026-03-0${index + 1} 00:00:00`, id);
    }
    const base = publishedPath(listing, primary);
    const second = await request.get(base + '?page=2');
    expect(second.status()).toBe(200);
    const data = await read<PublishedContentPage>(request, '/api/pages' + base + '?page=2');
    expect(data.children?.map(row => row.id)).toEqual(
      posts
        .slice(1, 21)
        .reverse()
        .map(row => row.id),
    );
    await gotoHydrated(page, base + '?page=2');
    await expect(page.locator('.post-card')).toHaveCount(20);
    const header = page.getByRole('banner');
    await expect(header).toBeVisible();
    // More-menu placement and bx-navigation are starter presentation details.
    if (await page.locator('bx-public-shell > bx-public-header').count()) {
      const menu = header.locator('bx-navigation').first();
      const blogLink = menu.locator('a[href="' + base + '"]:not(.more-menu a)');
      await expect(blogLink).toHaveCount(1);
      await expect(menu.getByText('N4 Item ' + RUN, { exact: false })).toHaveCount(0);
    }
    for (const [rel, path] of [
      ['canonical', base + '?page=2'],
      ['prev', base],
      ['next', base + '?page=3'],
    ] as const) {
      const href = await page.locator('head link[rel="' + rel + '"]').getAttribute('href');
      if (!href) throw new Error('Missing ' + rel + ' link.');
      expect(new URL(href).pathname + new URL(href).search).toBe(path);
    }
    expect((await request.get(base + '?page=4')).status()).toBe(404);
    const ordinary = await read<PublishedContentPage>(request, '/api/pages' + referencesPath);
    expect(
      await read<PublishedContentPage>(request, '/api/pages' + referencesPath + '?page=999'),
    ).toEqual(ordinary);
    await gotoHydrated(page, referencesPath + '?page=999');
    const canonical = await page.locator('head link[rel="canonical"]').getAttribute('href');
    if (!canonical) throw new Error('Missing ordinary page canonical.');
    expect(new URL(canonical).pathname + new URL(canonical).search).toBe(referencesPath);
    await signIn(page, account);
    await page.goto(
      new URL('content/pages?type=post&search=' + encodeURIComponent('N4 Item ' + RUN), REAL_ADMIN)
        .href,
    );
    const expectedTitles = equalIds.map(
      id => posts.find(post => post.id === id)?.translations[0]?.title ?? '',
    );
    await expect(listRows(page).locator('a.title').first()).toHaveText(expectedTitles[0] ?? '');
    await expect(listRows(page).locator('a.title').nth(1)).toHaveText(expectedTitles[1] ?? '');
    await expect(listRows(page).locator('a.title').nth(2)).toHaveText(expectedTitles[2] ?? '');
    await page.reload();
    await expect(listRows(page).locator('a.title').first()).toHaveText(expectedTitles[0] ?? '');
    await page.getByRole('columnheader', { name: 'Changed' }).getByRole('button').click();
    await expect(page).toHaveURL(/sort=changed/);
    await page.reload();
    await expect(page).toHaveURL(/sort=changed/);
    await moduleState(false);
    for (const path of [base, publishedPath(posts[0] ?? listing, primary)]) {
      expect((await request.get(path)).status()).toBe(404);
    }
    for (const path of ['/api/posts', '/api/categories', '/api/tags', '/api/feed']) {
      expect((await request.get(API + path)).status(), path).toBe(404);
    }
    expect((await request.get(referencesPath)).status()).toBe(200);
    const sitemap = await read<{ items: readonly { path: string }[] }>(request, '/api/sitemap');
    expect(sitemap.items.some(row => row.path.startsWith(base))).toBe(false);
    expect(JSON.stringify(await read<unknown>(request, '/api/navigation'))).not.toContain(base);
    await page.goto(REAL_ADMIN + 'content/structure');
    await page.getByRole('button', { name: 'New page', exact: true }).click();
    const dialog = page.locator('[data-create-page] dialog[open]');
    await expect(dialog.getByLabel('Type', { exact: true }).locator('option')).toHaveText([
      'Page',
      'Copy of an existing page',
    ]);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await moduleState(true);
    expect((await request.get(base + '?page=2')).status()).toBe(200);
    await page.goto(REAL_ADMIN + 'content/structure');
    await page.getByRole('button', { name: 'New page', exact: true }).click();
    await expect(dialog.getByLabel('Type', { exact: true }).locator('option')).toHaveText([
      'Page',
      'Post',
      'Listing',
      'Copy of an existing page',
    ]);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(errors).toEqual([]);
  } finally {
    await moduleState(active);
    await api.dispose();
  }
});

test('N4 layout keeps post inspector fields and the listing choice usable at 390, 1024 and 1440 pixels', async ({
  page,
}) => {
  test.setTimeout(120_000);
  resetPublicationLimits();
  const account = createAdmin('n4-layout');
  const api = await apiSession(account);
  const errors = observe(page);
  watchRequests(page);
  try {
    const category = await seedTerm(api, 'categories');
    const tag = await seedTerm(api, 'tags');
    const listing = await multilingualPage(api, 'N4 layout listing ' + RUN, [], {
      type: 'listing',
      listingType: 'news',
    });
    const post = await multilingualPage(
      api,
      'N4 layout post ' + RUN,
      [
        multilingualContent(
          'A long descriptive private name for the text of this post ' + RUN,
          'Layout text',
        ),
      ],
      {
        type: 'post',
        entry: { root: listing.root, parentId: listing.entryId, beforeId: null },
        publishedAt: '2026-01-01T00:00:00Z',
        categoryIds: [category.id],
        tagIds: [tag.id],
      },
    );
    await signIn(page, account);
    const pending = writes(page);
    const states: readonly GeometryState[] = [
      ...[390, 1024, 1440].flatMap(width =>
        (['light', 'dark'] as const).map(scheme => ({ width, scheme, enlarged: false })),
      ),
      { width: 390, scheme: 'light', enlarged: true },
    ];
    for (const state of states) {
      const label = state.width + '-' + state.scheme + '-' + (state.enlarged ? '200' : '100');
      await page.setViewportSize({ width: state.width, height: 900 });
      await page
        .context()
        .addCookies([{ name: 'bx_scheme', value: state.scheme, url: REAL_ADMIN }]);
      if (state.enlarged) {
        await page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('html{font-size:200% !important}');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        });
      }
      await openEditor(page, post.id);
      await expect(page.locator('html')).toHaveAttribute('data-scheme', state.scheme);
      if (state.enlarged) await expect(page.locator('html')).toHaveCSS('font-size', '32px');
      await expect(
        editor(page).getByRole('heading', { name: 'Text of the post', exact: true }),
      ).toBeVisible();
      await expect(editor(page).locator('bx-page-content-section .controls')).toHaveCount(0);
      await editor(page).locator('summary').filter({ hasText: 'Categories' }).click();
      await expect(
        editor(page).getByRole('checkbox', { name: category.name, exact: true }),
      ).toBeChecked();
      const date = editor(page).getByLabel('Publication date and time', { exact: true });
      await date.focus();
      await expect(date).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(editor(page).locator(':focus')).toBeInViewport();
      await settled(page, { loadingStates: true, animationFrames: true });
      const geometry = await editor(page).evaluate(host => ({
        width: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        controls: [
          ...host.querySelectorAll(
            '.inspector button, .inspector input:not([type=checkbox]), .save-bar button',
          ),
        ]
          .filter(node => node.getClientRects().length > 0)
          .map(node => {
            const rect = node.getBoundingClientRect();
            return { left: rect.left, right: rect.right, height: rect.height };
          }),
      }));
      expect(geometry.scrollWidth, label).toBeLessThanOrEqual(geometry.width + 1);
      expect(geometry.controls.length).toBeGreaterThan(6);
      for (const control of geometry.controls) {
        expect(control.left, label).toBeGreaterThanOrEqual(-1);
        expect(control.right, label).toBeLessThanOrEqual(geometry.width + 1);
      }
      await test.info().attach('n4-post-inspector-' + label, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
      await openEditor(page, listing.id);
      const section = editor(page).getByLabel('Section', { exact: true });
      await expect(section).toHaveValue('News');
      await section.scrollIntoViewIfNeeded();
      await expect(section).toBeInViewport();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        ),
      ).toBe(true);
      await expect(editor(page).locator('bx-page-content-section')).toHaveCount(0);
      await createInStructure(page, 'listing', undefined, 'news');
      await expect(editor(page).getByLabel('Section', { exact: true })).toHaveValue('News');
      // Leave the unmodified new listing; no fixture or working-copy write is needed for layout.
      expect(pending).toHaveLength(0);
    }
    expect(errors).toEqual([]);
  } finally {
    await api.dispose();
  }
});

const pageList = (page: Page): Locator => page.locator('bx-admin-page-list');
const listRows = (page: Page): Locator =>
  pageList(page).locator('tbody tr:visible, ul.cards > li:visible');
const listRow = (page: Page, id: string): Locator =>
  listRows(page).filter({ has: page.locator(`a[href*="/content/pages/${id}"]`) });
const n5Name = (label: string): string => `N5 ${label} ${RUN} ${randomUUID().slice(0, 8)}`;

const contentDetail = (page: Page): Locator => page.locator('bx-admin-content-detail');
const contentListRow = (page: Page, id: string): Locator =>
  listRows(page).filter({ has: page.locator(`a.title[href*="/content/blocks/${id}"]`) });

async function enterContents(page: Page): Promise<void> {
  await navigateIn(page, 'Content', 'Content blocks');
  await expect(pageList(page)).toBeVisible();
  await expect(pageList(page).locator('bx-skeleton')).toHaveCount(0);
}

async function searchContents(page: Page, term: string): Promise<void> {
  const search = pageList(page).getByRole('search').getByRole('searchbox');
  await search.fill(term);
  const loaded = page.waitForResponse(answer => {
    const url = new URL(answer.url());
    return (
      answer.request().method() === 'GET' &&
      url.pathname === '/api/admin/contents' &&
      url.searchParams.get('search') === term
    );
  });
  await search.press('Enter');
  expect((await loaded).status()).toBe(200);
  await expect(pageList(page).locator('.table-wrap[aria-busy="true"]')).toHaveCount(0);
}

async function standalone(
  api: APIRequestContext,
  name: string,
  body: string,
): Promise<EditorContent> {
  const response = await api.post(API + '/api/admin/contents', {
    data: { name, type: 'section', blocks: blocks(body) },
  });
  expect(response.status(), await response.text()).toBe(201);
  const item = (await response.json()) as PageActionItem;
  return read<EditorContent>(api, '/api/admin/contents/' + item.id);
}

async function contentAction(page: Page, id: string, action: string): Promise<void> {
  await contentListRow(page, id)
    .getByRole('button', { name: /^Actions for / })
    .click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}

async function saveContent(page: Page, id: string | null, status = 200): Promise<void> {
  const response = page.waitForResponse(
    answer =>
      new URL(answer.url()).pathname === '/api/admin/contents' + (id ? '/' + id : '') &&
      answer.request().method() === (id ? 'PUT' : 'POST'),
  );
  await contentDetail(page).getByRole('button', { name: 'Save', exact: true }).click();
  expect((await response).status()).toBe(status);
  if (status < 400)
    await expect(contentDetail(page).locator('.save-status')).toContainText('No unsaved changes');
}

async function contentTab(page: Page, locale: Locale): Promise<void> {
  const tab = contentDetail(page).getByRole('tab', { name: LANGUAGE_NAMES[locale], exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(contentDetail(page).locator('.translation')).toHaveAttribute('lang', locale);
}

async function publishContentChanges(page: Page): Promise<void> {
  const published = page.waitForResponse(
    answer =>
      new URL(answer.url()).pathname.endsWith('/languages/' + primary + '/state') &&
      answer.request().method() === 'POST',
  );
  await languageRow(page, primary)
    .getByRole('button', { name: 'Publish changes – ' + LANGUAGE_NAMES[primary], exact: true })
    .click();
  await page
    .locator('bx-publish-dialog dialog[open]')
    .getByRole('button', { name: 'Publish', exact: true })
    .click();
  expect((await published).status()).toBe(200);
  await expect(languageRow(page, primary)).toHaveAttribute('data-state', 'published');
}

async function enterPages(page: Page): Promise<void> {
  await navigateIn(page, 'Content', 'Pages');
  await expect(pageList(page)).toBeVisible();
  await expect(pageList(page).locator('bx-skeleton')).toHaveCount(0);
}

async function searchPages(page: Page, term: string): Promise<void> {
  const search = pageList(page).getByRole('searchbox', { name: 'Search pages', exact: true });
  await search.fill(term);
  const loaded = page.waitForResponse(answer => {
    const url = new URL(answer.url());
    return (
      answer.request().method() === 'GET' &&
      url.pathname === '/api/admin/pages' &&
      url.searchParams.get('search') === term
    );
  });
  await search.press('Enter');
  expect((await loaded).status()).toBe(200);
  await expect(page).toHaveURL(url => url.searchParams.get('search') === term);
  await expect(pageList(page).locator('.table-wrap[aria-busy="true"]')).toHaveCount(0);
}

async function rowAction(page: Page, saved: EditorPage, action: string): Promise<void> {
  await listRow(page, saved.id)
    .getByRole('button', { name: 'Actions for ' + saved.translations[0]?.title, exact: true })
    .click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}

async function lifecycle(
  api: APIRequestContext,
  id: string,
  action: 'trash' | 'restore',
): Promise<void> {
  const saved = await read<EditorPage>(api, '/api/admin/pages/' + id);
  const answer = await api.post(API + '/api/admin/pages/' + id + '/' + action, {
    data: { version: saved.version, publicationRevision: saved.publicationRevision },
  });
  expect(answer.status(), await answer.text()).toBe(200);
  expect(await answer.json()).toMatchObject({ changed: true });
}

async function languageTab(page: Page, locale: Locale): Promise<void> {
  const tab = editor(page).getByRole('tab', { name: LANGUAGE_NAMES[locale], exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(editor(page).locator('.translation')).toHaveAttribute('lang', locale);
}

/** Move through the actual tab order; never put focus on a control with script. */
async function keyboardTo(page: Page, target: Locator): Promise<void> {
  for (let step = 0; step < 120; step++) {
    if (await target.evaluate(element => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

async function n5MultilingualPage(
  api: APIRequestContext,
  title: string,
  rows: readonly EditorContentChange[],
  extra: Partial<EditorPageChange> = {},
): Promise<EditorPage> {
  const saved = await multilingualPage(api, title, rows, extra);
  const absent = unplannedLocales[0];
  if (absent) await pageState(api, saved.id, absent, 'absent');
  return read<EditorPage>(api, '/api/admin/pages/' + saved.id);
}

test.describe('N5b Contents workspace', () => {
  test.describe.configure({ mode: 'default' });
  test('N5b finds names and block words in both lists, combines filters and remembers its view and hint', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    resetPublicationLimits();
    await page.setViewportSize({ width: 1440, height: 1000 });
    const account = createAdmin('n5b-list');
    const api = await apiSession(account);
    const errors = observe(page);
    try {
      const group = n5Name('ÜbEr');
      const word = 'ÄpFeL' + randomUUID().replaceAll('-', '');
      const first = await seed(api, n5Name('usage 1'), [multilingualContent(group, word)]);
      const id = first.contents[0]?.contentId;
      if (!id) throw new Error('List journey requires shared content.');
      for (let index = 2; index <= 5; index++)
        await seed(api, n5Name('usage ' + index), [{ contentId: id }]);
      await pageState(api, first.id, primary, 'published');
      const unused = await standalone(api, group + ' unplaced', 'Independent text.');
      const archived = await standalone(api, group + ' archived', word);
      const shared = await read<EditorContent>(api, '/api/admin/contents/' + id);
      const blockId = shared.blocks[0]?.id;
      if (!blockId) throw new Error('Search canary requires a stored block identity.');
      const hiddenTerms = ['omittedIn', id.slice(-12), blockId.slice(-12)];
      expect(
        (
          await api.post(API + '/api/admin/contents/' + archived.id + '/trash', {
            data: { version: archived.version },
          })
        ).status(),
      ).toBe(200);
      await signIn(page, account);
      const initial = page.waitForResponse(
        answer =>
          new URL(answer.url()).pathname === '/api/admin/contents' &&
          !new URL(answer.url()).searchParams.get('search'),
      );
      await enterContents(page);
      const totals = (await (await initial).json()) as ContentListPage;
      await expect(page.locator('main h1')).toHaveText('Content blocks');
      const all = pageList(page).getByRole('tab', { name: /^Contents \(/ });
      const trash = pageList(page).getByRole('tab', { name: /^Trash \(/ });
      await expect(all).toHaveText(`Contents (${totals.total})`);
      await expect(trash).toHaveText(`Trash (${totals.trashTotal})`);
      await expect(all).toHaveAttribute('aria-selected', 'true');
      await expect(trash).toBeVisible();
      const hint = pageList(page).getByRole('button', { name: 'Show hint', exact: true });
      await expect(hint).toHaveAttribute('aria-expanded', 'false');
      await hint.click();
      await expect(pageList(page)).toContainText('A content on no page is not public.');
      await page.reload();
      await expect(hint).toHaveAttribute('aria-expanded', 'true');
      await pageList(page).getByRole('button', { name: 'Hide hint', exact: true }).click();
      await page.reload();
      await expect(hint).toHaveAttribute('aria-expanded', 'false');
      await searchContents(page, word.toLowerCase());
      await expect(listRows(page)).toHaveCount(1);
      const row = contentListRow(page, id);
      await expect(row).toContainText('Used on 5 pages');
      await expect(row.locator('td').nth(1).locator('span.address')).toHaveCount(3);
      await expect(row.getByRole('link', { name: 'and 2 more', exact: true })).toBeVisible();
      await expect(
        pageList(page).getByRole('columnheader', { name: 'Type', exact: true }),
      ).toHaveCount(0);
      await trash.click();
      await expect(trash).toHaveAttribute('aria-selected', 'true');
      await expect(contentListRow(page, archived.id)).toBeVisible();
      await expect(listRows(page)).toHaveCount(1);
      await all.click();
      await expect(all).toHaveAttribute('aria-selected', 'true');
      for (const term of hiddenTerms) {
        await searchContents(page, term);
        await expect(listRows(page)).toHaveCount(0);
      }
      await searchContents(page, group.toUpperCase());
      await expect(listRows(page)).toHaveCount(2);
      const filters = pageList(page).getByRole('search');
      await filters.getByLabel('Use', { exact: true }).selectOption('used');
      await expect(page).toHaveURL(url => (url.searchParams.get('usage') ?? '') === 'used');
      const matchingState = secondary === primary ? 'published' : 'draft';
      await filters.getByLabel('Status', { exact: true }).selectOption(matchingState);
      await expect(page).toHaveURL(url => (url.searchParams.get('state') ?? '') === matchingState);
      await filters.getByLabel('Language', { exact: true }).selectOption(secondary);
      await expect(page).toHaveURL(url => (url.searchParams.get('language') ?? '') === secondary);
      await expect(listRows(page)).toHaveCount(1);
      await expect(pageList(page).locator('bx-active-filters bx-chip')).toHaveCount(4);
      if (secondary === primary)
        await filters.getByLabel('Status', { exact: true }).selectOption('draft');
      await filters.getByLabel('Language', { exact: true }).selectOption(primary);
      await expect(page).toHaveURL(url => (url.searchParams.get('language') ?? '') === primary);
      await expect(pageList(page).getByText('No matching contents', { exact: true })).toBeVisible();
      if (secondary === primary)
        await filters.getByLabel('Status', { exact: true }).selectOption(matchingState);
      await filters.getByLabel('Language', { exact: true }).selectOption(secondary);
      await expect(page).toHaveURL(url => (url.searchParams.get('language') ?? '') === secondary);
      await expect(page).toHaveURL(url => url.searchParams.get('language') === secondary);
      await expect(row).toBeVisible();
      await page.reload();
      await expect(filters.getByLabel('Use', { exact: true })).toHaveValue('used');
      await expect(filters.getByLabel('Status', { exact: true })).toHaveValue(matchingState);
      await expect(filters.getByLabel('Language', { exact: true })).toHaveValue(secondary);
      await expect(row).toBeVisible();
      await pageList(page)
        .locator('bx-active-filters bx-chip')
        .filter({ hasText: 'Used on pages' })
        .getByRole('button')
        .click();
      await expect(pageList(page).locator('bx-active-filters bx-chip')).toHaveCount(3);
      await pageList(page)
        .locator('bx-active-filters')
        .getByRole('button', { name: 'Clear filters', exact: true })
        .click();
      await expect(page).toHaveURL(
        url => !url.searchParams.get('search') && !url.searchParams.get('usage'),
      );
      await expect(pageList(page).locator('bx-active-filters bx-chip')).toHaveCount(0);
      await searchContents(page, group);
      await filters.getByLabel('Use', { exact: true }).selectOption('unused');
      await expect(page).toHaveURL(url => (url.searchParams.get('usage') ?? '') === 'unused');
      await expect(contentListRow(page, unused.id)).toContainText('Used on 0 pages');
      await expect(listRows(page)).toHaveCount(1);
      await filters.getByLabel('Use', { exact: true }).selectOption('');
      await expect(page).toHaveURL(url => (url.searchParams.get('usage') ?? '') === '');
      for (const [label, sort] of [
        ['Name', 'name'],
        ['Used on', 'usage'],
        ['Changed', 'changed'],
      ]) {
        await pageList(page)
          .locator('thead')
          .getByRole('button', { name: label, exact: true })
          .click();
        await expect(page).toHaveURL(url => url.searchParams.get('sort') === sort);
        await expect(pageList(page).locator('.table-wrap[aria-busy="true"]')).toHaveCount(0);
        const query = new URL(page.url()).searchParams;
        const expected = await read<ContentListPage>(
          api,
          '/api/admin/contents?search=' +
            encodeURIComponent(group) +
            '&sort=' +
            sort +
            '&direction=' +
            query.get('direction'),
        );
        await expect(listRows(page).locator('a.title')).toHaveText(
          expected.items.map(item => item.name),
        );
      }
      await openEditor(page, first.id);
      await editor(page).getByRole('button', { name: 'Existing content', exact: true }).click();
      const picker = page.locator('bx-content-picker dialog[open]');
      for (const term of [word.toLowerCase(), group.toUpperCase(), ...hiddenTerms]) {
        const search = picker.getByRole('searchbox', { name: 'Search contents', exact: true });
        await search.fill(term);
        const loaded = page.waitForResponse(
          answer =>
            new URL(answer.url()).pathname === '/api/admin/contents' &&
            new URL(answer.url()).searchParams.get('search') === term,
        );
        await search.press('Enter');
        expect((await loaded).status()).toBe(200);
        await expect(picker.locator('.rows h3')).toHaveCount(
          term === group.toUpperCase() ? 2 : term === word.toLowerCase() ? 1 : 0,
        );
        if (term === word.toLowerCase()) await expect(picker.locator('.rows h3')).toHaveText(group);
      }
      await picker.getByRole('button', { name: 'Cancel', exact: true }).click();
      // Two page saves seed a whole window; no journey or API call per pagination row.
      const pagingGroup = n5Name('paging');
      for (const count of [20, 6])
        await seed(
          api,
          n5Name('paging holder'),
          Array.from({ length: count }, (_, index) =>
            newContent(`${pagingGroup} ${count}-${index}`, 'Paging fixture.'),
          ),
        );
      await enterContents(page);
      await searchContents(page, pagingGroup);
      await expect(listRows(page)).toHaveCount(25);
      await selectPage(pageList(page)).check();
      await expectSelected(pageList(page), 25);
      const pagination = pageList(page).locator('bx-pagination');
      await pagination.getByRole('link', { name: 'Next', exact: true }).click();
      await expect(page).toHaveURL(url => url.searchParams.get('page') === '2');
      await expect(listRows(page)).toHaveCount(1);
      await expectSelected(pageList(page), 0);
      await expect(pagination.locator('select')).toHaveValue('25');
      await expect(page).toHaveURL(url => url.searchParams.get('search') === pagingGroup);
      await pagination.locator('select').selectOption('50');
      await expect(page).toHaveURL(
        url => url.searchParams.get('size') === '50' && url.searchParams.get('page') === '1',
      );
      await expect(listRows(page)).toHaveCount(26);
      await page.reload();
      await expect(pagination.locator('select')).toHaveValue('50');
      await expect(listRows(page)).toHaveCount(26);
      expect(errors).toEqual([]);
    } finally {
      await api.dispose();
    }
  });

  test('N5b edits a standalone bilingual content, follows its usage and retains drafts through conflict and validation', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    resetPublicationLimits();
    const account = createAdmin('n5b-detail');
    const api = await apiSession(account);
    try {
      await signIn(page, account);
      await enterContents(page);
      await searchContents(page, n5Name('detail filter'));
      const listUrl = page.url();
      await page
        .locator('.page-header')
        .getByRole('button', { name: 'New content', exact: true })
        .click();
      await expect(page).toHaveURL(/\/content\/blocks\/new(?:\?|$)/);
      await page.reload();
      await expect(page).toHaveURL(/\/content\/blocks\/new(?:\?|$)/);
      await expect(
        contentDetail(page).getByRole('textbox', { name: 'Name', exact: true }),
      ).toBeEditable();
      await expect(contentDetail(page).locator('.badges bx-badge')).toHaveText('Not started');
      await expect(contentDetail(page).locator('.badges bx-chip')).toHaveText('Used on 0 pages');
      const name = n5Name('standalone');
      await contentDetail(page).getByRole('textbox', { name: 'Name', exact: true }).fill(name);
      await contentDetail(page).getByLabel('Block type', { exact: true }).selectOption('text');
      await contentDetail(page).getByRole('button', { name: 'Add block', exact: true }).click();
      await contentDetail(page).locator('textarea').fill('Standalone English text.');
      await contentTab(page, secondary);
      await contentDetail(page).locator('textarea').fill('Eigenständiger deutscher Text.');
      await saveContent(page, null, 201);
      await expect(page).toHaveURL(/\/content\/blocks\/(?!new(?:\?|$))[^/?]+(?:\?|$)/);
      const id = new URL(page.url()).pathname.split('/').at(-1);
      if (!id || id === 'new') throw new Error('New content did not receive an identity.');
      const errors = observe(page, '/api/admin/contents/' + id, [409, 422]);
      await page
        .locator('.page-header')
        .getByRole('link', { name: 'Back to Contents', exact: true })
        .click();
      await expect(page).toHaveURL(listUrl);
      await searchContents(page, name);
      await contentListRow(page, id).locator('a.title').click();
      if (secondary === primary)
        await expect(contentDetail(page).locator('.badges bx-badge')).toHaveText('Draft');
      const holder = await seed(api, n5Name('detail holder'), [{ contentId: id }]);
      await pageState(api, holder.id, primary, 'published');
      await page.reload();
      await contentTab(page, primary);
      await expect(contentDetail(page).locator('.badges bx-badge')).toHaveText('Published');
      await expect(contentDetail(page).locator('.badges bx-chip')).toHaveText('Used on 1 page');
      await contentTab(page, secondary);
      await expect(contentDetail(page).locator('.badges bx-badge')).toHaveText(
        secondary === primary ? 'Published' : 'Draft',
      );
      await expect(contentDetail(page).locator('.badges bx-chip')).toHaveText('Used on 1 page');
      await contentDetail(page)
        .getByRole('complementary', { name: 'Used on', exact: true })
        .locator(`a[href$="/content/pages/${holder.id}"]`)
        .click();
      await expect(editor(page)).toBeVisible();
      const section = content(page, name);
      await section.getByRole('button', { name: /^More actions for / }).click();
      await page.getByRole('menuitem', { name: 'Open in Contents', exact: true }).click();
      await expect(
        contentDetail(page).getByRole('textbox', { name: 'Name', exact: true }),
      ).toHaveValue(name);
      const current = await read<EditorContent>(api, '/api/admin/contents/' + id);
      expect(
        (
          await api.put(API + '/api/admin/contents/' + id, {
            data: { version: current.version, name: name + ' remote', blocks: current.blocks },
          })
        ).status(),
      ).toBe(200);
      await contentTab(page, primary);
      await contentDetail(page)
        .getByRole('textbox', { name: 'Name', exact: true })
        .fill(name + ' local');
      await contentDetail(page).locator('textarea').fill('Local English survives conflict.');
      await saveContent(page, id, 409);
      await expect(contentDetail(page).locator('[data-content-conflict]')).toBeFocused();
      await expect(contentDetail(page).locator('textarea')).toHaveValue(
        'Local English survives conflict.',
      );
      await expect(
        contentDetail(page).getByRole('textbox', { name: 'Name', exact: true }),
      ).toHaveValue(name + ' local');
      await contentDetail(page)
        .getByRole('button', { name: 'Load current version', exact: true })
        .click();
      await expect(
        contentDetail(page).getByRole('textbox', { name: 'Name', exact: true }),
      ).toHaveValue(name + ' remote');
      await contentTab(page, secondary);
      await contentDetail(page).locator('textarea').fill('v'.repeat(20001));
      await contentTab(page, primary);
      await saveContent(page, id, 422);
      await expect(
        contentDetail(page).getByRole('tab', { name: LANGUAGE_NAMES[secondary], exact: true }),
      ).toHaveAttribute('aria-selected', 'true');
      await expect(contentDetail(page).locator('textarea')).toBeFocused();
      await expect(contentDetail(page).locator('textarea')).toHaveAttribute('aria-invalid', 'true');
      await expect(contentDetail(page).locator('textarea')).toHaveValue('v'.repeat(20001));
      await contentDetail(page).locator('textarea').fill('Geänderter deutscher Text.');
      await contentDetail(page)
        .getByRole('textbox', { name: 'Name', exact: true })
        .fill(name + ' edited');
      await contentTab(page, primary);
      await contentDetail(page).locator('textarea').fill('Edited English text.');
      await saveContent(page, id);
      const saved = await read<EditorContent>(api, '/api/admin/contents/' + id);
      expect(saved.name).toBe(name + ' edited');
      expect(saved.blocks[0]?.translations).toMatchObject({
        ...(secondary !== primary ? { [secondary]: { body: 'Geänderter deutscher Text.' } } : {}),
        [primary]: { body: 'Edited English text.' },
      });
      expect(errors).toEqual([]);
    } finally {
      await api.dispose();
    }
  });
  test('N5b trashes shared public content, restores each placement as draft, copies and deletes with a fresh password', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    resetPublicationLimits();
    await page.setViewportSize({ width: 1440, height: 1000 });
    const account = createAdmin('n5b-trash');
    const api = await apiSession(account);
    try {
      const name = n5Name('shared lifecycle');
      const body = 'Shared lifecycle ' + randomUUID();
      const first = await seed(api, n5Name('first lifecycle'), [
        newContent(n5Name('before'), 'Before retained.'),
        newContent(name, body),
      ]);
      const id = first.contents[1]?.contentId;
      if (!id) throw new Error('Trash journey requires the second content.');
      const second = await seed(api, n5Name('second lifecycle'), [
        newContent(n5Name('other'), 'Other retained.'),
        { contentId: id },
      ]);
      const errors = observe(page, '/api/admin/contents/' + id, [403]);
      for (const saved of [first, second]) await pageState(api, saved.id, primary, 'published');
      const publicBodies = async (visible: readonly boolean[]): Promise<void> => {
        for (const [index, saved] of [first, second].entries()) {
          const answer = await request.get(publishedPath(saved, primary));
          expect(answer.status()).toBe(200);
          const html = await answer.text();
          expect(html.includes(body), saved.id).toBe(visible[index]);
          expect(html).toContain(saved.id === first.id ? 'Before retained.' : 'Other retained.');
        }
      };
      await publicBodies([true, true]);
      await enterFromWebsite(page);
      await page.getByRole('checkbox', { name: 'Stay signed in', exact: true }).check();
      await submitSignIn(page, account);
      await enterContents(page);
      await searchContents(page, name);
      await contentAction(page, id, 'Make a copy');
      await expect(listRows(page)).toHaveCount(2);
      const copies = await read<ContentListPage>(
        api,
        '/api/admin/contents?search=' + encodeURIComponent(name + ' (copy)'),
      );
      const copy = copies.items[0];
      if (!copy) throw new Error('Copy was not created.');
      await expect(contentListRow(page, copy.id)).toContainText(name + ' (copy)');
      await expect(contentListRow(page, copy.id)).toContainText('Used on 0 pages');
      const selected = await read<EditorContent>(api, '/api/admin/contents/' + id);
      // Selection holds the old version; this is a real competing edit, not a mocked bulk result.
      expect(
        (
          await api.put(API + '/api/admin/contents/' + id, {
            data: { version: selected.version, name, blocks: selected.blocks },
          })
        ).status(),
      ).toBe(200);
      await selectPage(pageList(page)).check();
      await bulkAction(pageList(page), 'Move to trash');
      const bulk = pageList(page).locator('bx-dialog dialog[open]');
      await expect(bulk).toContainText('1 of the 2 selected contents');
      await bulk.getByRole('button', { name: 'Move to trash', exact: true }).click();
      const result = pageList(page).locator('bx-list-report');
      await expect(result.locator('.summary')).toContainText('moved to the trash');
      const details = result.getByRole('button', { name: 'Show details', exact: true });
      await expect(details).toBeFocused();
      await details.click();
      await expect(result.locator('dialog[open] li')).toContainText(name + ':');
      await page.keyboard.press('Escape');
      await expect(details).toBeFocused();
      await expect(contentListRow(page, copy.id)).toHaveCount(0);
      await expect(contentListRow(page, id)).toBeVisible();
      await contentAction(page, id, 'Move to trash');
      const confirmation = page.locator('bx-page-lifecycle dialog[open]');
      for (const saved of [first, second])
        await expect(confirmation).toContainText(saved.translations[0]?.title ?? 'missing title');
      await expect(confirmation).toContainText('The website changes immediately.');
      await confirmation.getByRole('button', { name: 'Move to trash', exact: true }).click();
      await expect(pageList(page).getByText('No matching contents', { exact: true })).toBeVisible();
      await expect(contentListRow(page, id)).toHaveCount(0);
      await publicBodies([false, false]);
      for (const saved of [first, second]) {
        await openEditor(page, saved.id);
        const section = content(page, name);
        await expect(editor(page).locator('bx-page-content-section')).toHaveCount(2);
        await expect(section).toContainText(
          'This content is in the trash and is not shown on the page.',
        );
        await expect(section.locator('bx-content-body')).toHaveCount(0);
        await expect(
          section.getByRole('button', { name: 'Restore content', exact: true }),
        ).toBeVisible();
      }
      await enterContents(page);
      await searchContents(page, name);
      // Tab, arrows, typing and Enter are the only interactions from the view change through Restore.
      const all = pageList(page).getByRole('tab', { name: /^Contents \(/ });
      const trash = pageList(page).getByRole('tab', { name: /^Trash \(/ });
      await keyboardTo(page, all);
      await page.keyboard.press('ArrowRight');
      await expect(trash).toHaveAttribute('aria-selected', 'true');
      const search = pageList(page).getByRole('search').getByRole('searchbox');
      await keyboardTo(page, search);
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type(name);
      await page.keyboard.press('Enter');
      await expect(contentListRow(page, id)).toBeVisible();
      const restore = contentListRow(page, id).getByRole('button', {
        name: 'Restore',
        exact: true,
      });
      await keyboardTo(page, restore);
      await page.keyboard.press('Enter');
      await expect(pageList(page).locator('.count')).toBeFocused();
      const restored = await read<EditorContent>(api, '/api/admin/contents/' + id);
      expect(restored.languages.find(row => row.locale === primary)?.state).toBe('draft');
      await publicBodies([false, false]);
      for (const saved of [first, second]) {
        await openEditor(page, saved.id);
        await expect(editor(page).locator('bx-page-content-section h3')).toHaveText(
          saved.contents.map(row => row.name),
        );
        const section = await openContent(page, name);
        await expect(section.locator('textarea')).toHaveValue(body);
        await expect(section.locator('bx-badge')).toHaveText('Draft');
        await expect(
          section.getByRole('button', { name: 'Restore content', exact: true }),
        ).toHaveCount(0);
      }
      await openEditor(page, first.id);
      await publishContentChanges(page);
      await publicBodies([true, false]);
      await openEditor(page, second.id);
      await publishContentChanges(page);
      await publicBodies([true, true]);
      await enterContents(page);
      await searchContents(page, name);
      await contentAction(page, id, 'Move to trash');
      await confirmation.getByRole('button', { name: 'Move to trash', exact: true }).click();
      await expect(contentListRow(page, id)).toHaveCount(0);
      await trash.click();
      await expect(trash).toHaveAttribute('aria-selected', 'true');
      const remembered = (await page.context().cookies()).filter(
        cookie => cookie.name === '__Host-bx_remember',
      );
      expect(remembered).toHaveLength(1);
      await page.context().clearCookies();
      await page.context().addCookies(remembered);
      await page.reload();
      await contentAction(page, id, 'Delete permanently');
      await expect(confirmation).toContainText(
        'Its pages stay and lose this content for good; media stay.',
      );
      const refusal = page.waitForResponse(
        answer =>
          new URL(answer.url()).pathname === '/api/admin/contents/' + id &&
          answer.request().method() === 'DELETE' &&
          answer.status() === 403,
      );
      await confirmation.getByRole('button', { name: 'Delete permanently', exact: true }).click();
      expect(await (await refusal).json()).toMatchObject({
        code: 'password_confirmation_required',
      });
      const password = page.getByRole('dialog', { name: 'Confirm your password', exact: true });
      await expect(password).toBeVisible();
      expect((await read<EditorContent>(api, '/api/admin/contents/' + id)).trashed).toBe(true);
      await password.getByLabel('Password', { exact: true }).fill(account.password);
      await password.getByRole('button', { name: 'Confirm password', exact: true }).click();
      await expect(contentListRow(page, id)).toHaveCount(0);
      expect((await api.get(API + '/api/admin/contents/' + id)).status()).toBe(404);
      for (const saved of [first, second]) {
        const after = await read<EditorPage>(api, '/api/admin/pages/' + saved.id);
        expect(after.contents.map(row => row.contentId)).toEqual([saved.contents[0]?.contentId]);
        await openEditor(page, saved.id);
        await expect(editor(page).locator('bx-page-content-section')).toHaveCount(1);
      }
      await publicBodies([false, false]);
      expect(errors).toEqual([]);
    } finally {
      await api.dispose();
    }
  });

  test('N5b hides forbidden screen actions and page names while real restricted calls leave content unchanged', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    resetPublicationLimits();
    const account = createAdmin('n5b-controls');
    const api = await apiSession(account);
    const restricted = createAdmin('n5b-refused');
    sql('UPDATE app_user SET profiles = ? WHERE email = ?', '["ROLE_CONTACT"]', restricted.email);
    const denied = await apiSession(restricted);
    const errors = observe(page);
    try {
      const name = n5Name('permission content');
      const holder = await seed(api, n5Name('private page title'), [
        newContent(name, 'Private content canary.'),
      ]);
      const id = holder.contents[0]?.contentId;
      if (!id) throw new Error('Permissions need a content.');
      await pageState(api, holder.id, primary, 'published');
      const saved = await read<EditorContent>(api, '/api/admin/contents/' + id);
      let removed = ['content.delete'];
      await page.route('**/api/me', async route => {
        const answer = await route.fetch();
        const body = (await answer.json()) as { permissions?: string[] };
        if (body.permissions)
          body.permissions = body.permissions.filter(value => !removed.includes(value));
        await route.fulfill({ response: answer, json: body });
      });
      await signIn(page, account);
      await page.reload();
      await enterContents(page);
      await searchContents(page, name);
      await expect(contentListRow(page, id)).toBeVisible();
      await expect(pageList(page).getByRole('checkbox')).toHaveCount(0);
      await expect(pageList(page).getByRole('tab', { name: /^Trash \(/ })).toHaveCount(0);
      await contentListRow(page, id)
        .getByRole('button', { name: /^Actions for / })
        .click();
      await expect(page.getByRole('menuitem', { name: 'Make a copy', exact: true })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Move to trash', exact: true })).toHaveCount(
        0,
      );
      await page.keyboard.press('Escape');
      removed = ['content.write'];
      await page.reload();
      await expect(contentListRow(page, id)).toBeVisible();
      await expect(
        page.locator('.page-header').getByRole('button', { name: 'New content', exact: true }),
      ).toHaveCount(0);
      await contentListRow(page, id)
        .getByRole('button', { name: /^Actions for / })
        .click();
      await expect(
        page.getByRole('menuitem', { name: 'Move to trash', exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Make a copy', exact: true })).toHaveCount(0);
      await page.keyboard.press('Escape');
      await contentListRow(page, id).locator('a.title').click();
      await expect(
        contentDetail(page).getByRole('textbox', { name: 'Name', exact: true }),
      ).toBeDisabled();
      await expect(contentDetail(page).locator('textarea')).toBeDisabled();
      await expect(
        contentDetail(page).getByRole('button', { name: 'Save', exact: true }),
      ).toHaveCount(0);
      removed = ['page.read'];
      await page.reload();
      const usage = contentDetail(page).getByRole('complementary', {
        name: 'Used on',
        exact: true,
      });
      await expect(usage).toContainText('Used on 1 page');
      await expect(usage.locator('a')).toHaveCount(0);
      await expect(contentDetail(page)).not.toContainText(
        holder.translations[0]?.title ?? 'missing title',
      );
      await contentDetail(page).getByRole('button', { name: 'Move to trash', exact: true }).click();
      const confirmation = page.locator('bx-page-lifecycle dialog[open]');
      await expect(confirmation).toContainText('from 1 page.');
      await expect(confirmation).toContainText(
        'If a page is public, the website changes immediately.',
      );
      await expect(confirmation).not.toContainText(
        holder.translations[0]?.title ?? 'missing title',
      );
      await expect(confirmation).not.toContainText('Public now:');
      await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page
        .locator('.page-header')
        .getByRole('link', { name: 'Back to Contents', exact: true })
        .click();
      await expect(contentListRow(page, id)).toContainText('Used on 1 page');
      await expect(contentListRow(page, id)).not.toContainText(
        holder.translations[0]?.title ?? 'missing title',
      );
      const url = API + '/api/admin/contents/' + id;
      for (const path of [
        '',
        '/' + id,
        '/' + id + '/trash-check',
        '?search=canary&usage=used',
        '?status=trash',
      ]) {
        const answer = await denied.get(API + '/api/admin/contents' + path);
        expect(answer.status()).toBe(403);
        const body = await answer.text();
        for (const canary of [
          name,
          'Private content canary.',
          holder.translations[0]?.title ?? 'missing title',
        ])
          expect(body).not.toContain(canary);
      }
      const missingPermission = async (answer: APIResponse): Promise<void> => {
        expect(answer.status()).toBe(403);
        const problem = (await answer.json()) as { code?: string };
        expect(problem).toMatchObject({
          type: 'about:blank',
          title: 'Forbidden',
          status: 403,
          detail: 'Access to this resource is not allowed.',
        });
        // Missing permissions use the generic problem; password freshness has a distinct code.
        expect(problem.code).toBeUndefined();
      };
      const data = { version: saved.version, name: saved.name, blocks: saved.blocks };
      await missingPermission(
        await denied.post(API + '/api/admin/contents', {
          data: { name, type: 'section', blocks: saved.blocks },
        }),
      );
      await missingPermission(await denied.put(url, { data }));
      await missingPermission(
        await denied.post(url + '/copy', { data: { name: name + ' (copy)' } }),
      );
      for (const action of ['trash', 'restore'])
        await missingPermission(
          await denied.post(url + '/' + action, { data: { version: saved.version } }),
        );
      await missingPermission(await denied.delete(url, { data: { version: saved.version } }));
      for (const action of ['trash', 'restore', 'delete'])
        await missingPermission(
          await denied.post(API + '/api/admin/contents/bulk', {
            data: { action, items: [{ id, version: saved.version }] },
          }),
        );
      expect(await read<EditorContent>(api, '/api/admin/contents/' + id)).toEqual(saved);
      expect(errors).toEqual([]);
    } finally {
      await denied.dispose();
      await api.dispose();
    }
  });

  test('N5b list and detail reflow in light and dark at four widths and 200 percent text', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    resetPublicationLimits();
    const account = createAdmin('n5b-layout');
    const api = await apiSession(account);
    const errors = observe(page);
    try {
      const name = n5Name(
        'Long multilingual accessibility and editorial information ' + 'name '.repeat(6),
      );
      const holder = await seed(api, n5Name('long address and title'), [
        multilingualContent(name, 'Long content for reflow.'),
      ]);
      const id = holder.contents[0]?.contentId;
      if (!id) throw new Error('Layout needs a content.');
      await seed(api, n5Name('second layout usage'), [{ contentId: id }]);
      const archived = await standalone(api, name + ' trash', 'Trashed reflow text.');
      expect(
        (
          await api.post(API + '/api/admin/contents/' + archived.id + '/trash', {
            data: { version: archived.version },
          })
        ).status(),
      ).toBe(200);
      await signIn(page, account);
      await enterContents(page);
      for (const enlarged of [false, true]) {
        await page.addInitScript(value => {
          if (!value) return;
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('html{font-size:200% !important}');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        }, enlarged);
        for (const width of [390, 768, 1024, 1440]) {
          for (const scheme of ['light', 'dark'] as const) {
            const state = `${width}/${scheme}/${enlarged ? 200 : 100}`;
            await page.setViewportSize({ width, height: 1000 });
            await page
              .context()
              .addCookies([{ name: 'bx_scheme', value: scheme, url: REAL_ADMIN }]);
            for (const view of ['active', 'detail', 'trash']) {
              const host = view === 'detail' ? contentDetail(page) : pageList(page);
              const path =
                view === 'detail'
                  ? '/' + id
                  : '?search=' +
                    encodeURIComponent(name) +
                    '&status=' +
                    (view === 'trash' ? 'trash' : '');
              await page.goto(REAL_ADMIN + 'content/blocks' + path);
              await expect(page.locator('html')).toHaveAttribute('data-scheme', scheme);
              if (enlarged) await expect(page.locator('html')).toHaveCSS('font-size', '32px');
              if (view === 'detail') {
                await expect(
                  contentDetail(page).getByRole('textbox', { name: 'Name', exact: true }),
                ).toHaveValue(name);
              } else {
                const row = contentListRow(page, view === 'trash' ? archived.id : id);
                await expect(row).toBeVisible();
                if (width < 1024) await expect(host.locator('ul.cards')).toBeVisible();
                if (width === 1024 && !enlarged) {
                  const nameCell = await row.locator('th[scope="row"]').boundingBox();
                  expect(nameCell?.width, `${state}/${view}`).toBeGreaterThanOrEqual(200);
                }
                if (view === 'trash')
                  await expect(
                    row.getByRole('button', { name: 'Restore', exact: true }),
                  ).toBeVisible();
              }
              await settled(page, { loadingStates: true, animationFrames: true });
              const overflow = await host.evaluate(element => ({
                scroll: document.documentElement.scrollWidth,
                viewport: document.documentElement.clientWidth,
                fields: [
                  ...element.querySelectorAll(
                    'input:not([type="checkbox"]), textarea, select, .save-bar button',
                  ),
                ]
                  .filter(control => control.getClientRects().length > 0)
                  .map(control => ({
                    left: control.getBoundingClientRect().left,
                    right: control.getBoundingClientRect().right,
                  })),
              }));
              expect(overflow.scroll, state).toBeLessThanOrEqual(overflow.viewport + 1);
              for (const field of overflow.fields) {
                expect(field.left, state).toBeGreaterThanOrEqual(-1);
                expect(field.right, state).toBeLessThanOrEqual(overflow.viewport + 1);
              }
            }
          }
        }
      }
      expect(errors).toEqual([]);
    } finally {
      await api.dispose();
    }
  });
});

test.describe('N5 Pages list', () => {
  test.describe.configure({ mode: 'default' });

  test('N5 Pages combines block search, type and language state, keeps its view, and reflows at all four widths', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    resetPublicationLimits();
    await page.setViewportSize({ width: 1440, height: 1000 });
    const account = createAdmin('n5-list');
    const api = await apiSession(account);
    const errors = observe(page);
    try {
      const group = n5Name('list');
      const needle = 'blockneedle' + randomUUID().replaceAll('-', '');
      const featured = await n5MultilingualPage(
        api,
        group + ' ' + 'Long title '.repeat(8).trimEnd(),
        [multilingualContent(n5Name('private body'), needle)],
      );
      const archived = await seed(api, group + ' archived ' + 'Long title '.repeat(8).trimEnd(), [
        newContent(n5Name('archived body'), needle),
      ]);
      for (const locale of publishedLocales) await pageState(api, featured.id, locale, 'published');
      for (let index = 0; index < 25; index++) await seed(api, group + ' item ' + index, []);
      await signIn(page, account);
      await enterPages(page);
      const allTab = pageList(page).getByRole('tab', { name: /^Pages \(/ });
      const trashTab = pageList(page).getByRole('tab', { name: /^Trash \(/ });
      await searchPages(page, group + ' archived');
      await expect(listRows(page)).toHaveCount(1);
      await lifecycle(api, archived.id, 'trash');
      await page.reload();
      await expect(listRows(page)).toHaveCount(0);
      await trashTab.click();
      await expect(listRow(page, archived.id)).toBeVisible();
      await expect(listRows(page)).toHaveCount(1);
      await allTab.click();
      await expect(listRows(page)).toHaveCount(0);
      await searchPages(page, needle);
      await expect(listRows(page)).toHaveCount(1);
      await listRow(page, featured.id)
        .getByRole('button', {
          name: 'Actions for ' + featured.translations[0]?.title,
          exact: true,
        })
        .click();
      const menu = page.getByRole('menu');
      await expect(menu.locator(`a[href*="/content/pages/${featured.id}"]`)).toHaveText('Edit');
      await expect(menu.locator(`a[href="${publishedPath(featured, primary)}"]`)).toHaveText(
        'View on the website',
      );
      await expect(menu.locator(`a[href*="select=${featured.entryId}"]`)).toHaveText(
        'Show in structure',
      );
      await expect(
        menu.getByRole('menuitem', { name: 'Move to trash', exact: true }),
      ).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(
        listRow(page, featured.id).getByRole('group', {
          name: 'Published: ' + [...publishedLocales].sort().map(englishLanguageName).join(', '),
          exact: true,
        }),
      ).toBeVisible();
      if (fixtureLocales.length < 3) {
        await pageState(api, featured.id, tertiary, 'draft');
        await page.reload();
      }
      await expect(
        listRow(page, featured.id).locator('abbr[title="' + englishLanguageName(tertiary) + '"]'),
      ).toHaveText(tertiary.toUpperCase());
      await expect(
        listRow(page, featured.id)
          .getByRole('group', { name: 'Draft: ' + englishLanguageName(tertiary), exact: true })
          .locator('bx-badge'),
      ).toHaveAttribute('data-tone', 'warning');
      await pageList(page)
        .getByRole('search')
        .getByLabel('Type', { exact: true })
        .selectOption('page');
      await expect(
        pageList(page).getByLabel('Status', { exact: true }).locator('option'),
      ).toContainText(['Not started', 'Not planned']);
      await pageList(page).getByLabel('Status', { exact: true }).selectOption('draft');
      await pageList(page).getByLabel('Language', { exact: true }).selectOption(tertiary);
      await expect(listRows(page)).toHaveCount(1);
      if (secondary === tertiary) {
        await pageState(api, featured.id, tertiary, 'published');
        await page.reload();
      }
      await pageList(page).getByLabel('Language', { exact: true }).selectOption(secondary);
      await expect(pageList(page).getByText('No matching pages', { exact: true })).toBeVisible();
      if (secondary === tertiary) {
        await pageState(api, featured.id, tertiary, 'draft');
        await page.reload();
      }
      await pageList(page).getByLabel('Language', { exact: true }).selectOption(tertiary);
      await expect(listRows(page)).toHaveCount(1);
      await expect(pageList(page).locator('bx-chip')).toHaveCount(4);
      await pageList(page)
        .locator('bx-chip')
        .filter({ hasText: 'Type: Page' })
        .getByRole('button')
        .click();
      await expect(pageList(page).locator('bx-chip')).toHaveCount(3);
      await pageList(page)
        .getByRole('search')
        .getByLabel('Type', { exact: true })
        .selectOption('page');
      await expect(pageList(page).locator('bx-chip')).toHaveCount(4);
      await page.reload();
      await expect(pageList(page).getByLabel('Language', { exact: true })).toHaveValue(tertiary);
      await expect(listRow(page, featured.id)).toBeVisible();
      await page
        .locator('.page-header')
        .getByRole('button', { name: 'New page', exact: true })
        .click();
      const creation = pageList(page).locator('[data-create-page] dialog[open]');
      await expect(creation.getByLabel('Type', { exact: true }).locator('option')).toHaveText([
        'Page',
        'Post',
        'Listing',
        'Copy of an existing page',
      ]);
      await creation.getByLabel('Parent entry', { exact: true }).selectOption(featured.entryId);
      await expect(creation.locator('code')).toHaveText(publishedPath(featured, primary) + '/…');
      await expect(creation.getByRole('textbox', { name: 'Title', exact: true })).toHaveCount(0);
      await creation.getByRole('button', { name: 'Create and edit', exact: true }).click();
      await expect(page).toHaveURL(/\/content\/pages\/new(?:\?|$)/);
      const creationUrl = page.url();
      await page.reload();
      await expect(page).toHaveURL(creationUrl);
      await expect(editor(page).locator('.address').first()).toContainText(
        publishedPath(featured, primary),
      );

      await expect(editor(page).getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
        '',
      );
      await page
        .locator('.page-header')
        .getByRole('link', { name: 'Back to Pages', exact: true })
        .click();
      await expect(pageList(page).getByLabel('Language', { exact: true })).toHaveValue(tertiary);
      await pageList(page).getByRole('button', { name: 'Clear filters', exact: true }).click();
      await expect(pageList(page).locator('bx-chip')).toHaveCount(0);
      await searchPages(page, group);
      await expect(listRows(page)).toHaveCount(25);
      await pageList(page)
        .locator('th')
        .getByRole('button', { name: 'Title', exact: true })
        .click();
      await expect(page).toHaveURL(url => url.searchParams.get('sort') === 'title');
      await expect(pageList(page).locator('th[aria-sort="ascending"]')).toContainText('Title');
      await pageList(page)
        .locator('bx-pagination')
        .getByRole('link', { name: 'Next', exact: true })
        .click();
      await expect(page).toHaveURL(url => url.searchParams.get('page') === '2');
      await expect(listRows(page)).toHaveCount(1);
      await expect(page).toHaveURL(
        url => url.searchParams.get('search') === group && url.searchParams.get('sort') === 'title',
      );
      await expect(pageList(page).locator('bx-pagination select')).toHaveValue('25');
      await pageList(page)
        .locator('bx-pagination')
        .getByRole('link', { name: 'Previous', exact: true })
        .click();
      for (const [label, sort] of [
        ['Type', 'type'],
        ['Status per language', 'state'],
        ['Changed', 'changed'],
      ]) {
        await pageList(page)
          .locator('th')
          .getByRole('button', { name: label, exact: true })
          .click();
        await expect(page).toHaveURL(url => url.searchParams.get('sort') === sort);
      }
      await searchPages(page, needle);
      for (const enlarged of [false, true]) {
        // Reflow is applied before the next document's first paint, as in the N2 layout case.
        await page.addInitScript(value => {
          if (!value) return;
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('html{font-size:200% !important}');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        }, enlarged);
        for (const width of [390, 768, 1024, 1440]) {
          for (const scheme of ['light', 'dark'] as const) {
            await page.setViewportSize({ width, height: 1000 });
            await page
              .context()
              .addCookies([{ name: 'bx_scheme', value: scheme, url: new URL(page.url()).origin }]);
            for (const status of ['', 'trash']) {
              await page.goto(REAL_ADMIN + 'content/pages?search=' + needle + '&status=' + status);
              await expect(page.locator('html')).toHaveAttribute('data-scheme', scheme);
              if (enlarged) await expect(page.locator('html')).toHaveCSS('font-size', '32px');
              const row = listRow(page, status === 'trash' ? archived.id : featured.id);
              await expect(row).toBeVisible();
              await settled(page, { loadingStates: true, animationFrames: true });
              if (width < 1024) await expect(pageList(page).locator('ul.cards')).toBeVisible();
              if (!enlarged && width >= 1024) {
                const headers = pageList(page).locator('thead th[data-width]');
                const widths = await headers.evaluateAll(elements =>
                  elements.map(element => element.getBoundingClientRect().width),
                );
                expect(widths).toEqual(
                  status === 'trash'
                    ? [width >= 1280 ? 128 : 104, 112, 216]
                    : [width >= 1280 ? 128 : 104, width >= 1280 ? 256 : 224, 112, 88],
                );
              }
              const geometry = await row.locator('a.title').evaluate(element => ({
                title: element.getBoundingClientRect().width,
                scroll: document.documentElement.scrollWidth,
                viewport: document.documentElement.clientWidth,
              }));
              expect(
                geometry.title,
                `${status}/${width}/${scheme}/${enlarged}`,
              ).toBeGreaterThanOrEqual(160);
              if (width === 390) expect(geometry.scroll).toBeLessThanOrEqual(geometry.viewport + 1);
            }
          }
        }
      }
      expect(errors).toEqual([]);
    } finally {
      await api.dispose();
    }
  });

  // The other lists are in layout-admin.spec.ts.
  test('N5 no list of pages, posts and contents moves its entries when they are selected', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    resetPublicationLimits();
    await page.setViewportSize({ width: 1440, height: 1000 });
    const account = createAdmin('n5-still');
    const api = await apiSession(account);
    try {
      const listing = await n5MultilingualPage(api, n5Name('still listing'), [], {
        type: 'listing',
        listingType: 'blog',
      });
      // Two posts with a content each: with a single one, "one entry" already is the whole page of the list.
      for (const name of ['still post', 'still second post'])
        await n5MultilingualPage(
          api,
          n5Name(name),
          [multilingualContent(n5Name(`${name} body`), 'A content for the list.')],
          {
            type: 'post',
            entry: { root: listing.root, parentId: listing.entryId, beforeId: null },
          },
        );
      await signIn(page, account);
      for (const [path, views] of [
        ['pages', undefined],
        ['posts', LONGEST_WORDS],
        ['blocks', undefined],
      ] as const) {
        await page.goto(`${REAL_ADMIN}content/${path}`);
        await expect(pageList(page)).toBeVisible();
        await expectEntriesStay(page, path, { views });
      }
    } finally {
      await api.dispose();
    }
  });

  test('N5 an open removal confirmation keeps a newly published translation online', async ({
    page,
    request,
  }) => {
    resetPublicationLimits();
    const publisher = await apiSession(createAdmin('n5-publisher'));
    try {
      const title = n5Name('publication conflict');
      const saved = await n5MultilingualPage(publisher, title, [
        multilingualContent(n5Name('body'), 'Still online after confirmation'),
      ]);
      await signIn(page, createAdmin('n5-removal'));
      await enterPages(page);
      await searchPages(page, title);
      await rowAction(page, saved, 'Move to trash');
      const dialog = page.locator('bx-page-lifecycle dialog[open]');
      await expect(dialog).toBeVisible();
      await pageState(publisher, saved.id, secondary, 'published');
      await dialog.getByRole('button', { name: 'Move to trash', exact: true }).click();
      await expect(page.locator('[data-lifecycle-error]')).toContainText(
        'Version or state conflict',
      );
      const response = await request.get(publishedPath(saved, secondary));
      expect(response.status()).toBe(200);
      expect(await response.text()).toContain('Still online after confirmation');
      await lifecycle(publisher, saved.id, 'trash');
    } finally {
      await publisher.dispose();
    }
  });

  test('N5 trash reports a stale bulk item, restores drafts by keyboard, names collisions and gates permanent deletion', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    resetPublicationLimits();
    const account = createAdmin('n5-trash');
    const api = await apiSession(account);
    try {
      const group = n5Name('trash');
      const first = await n5MultilingualPage(api, group + ' first', [
        multilingualContent(n5Name('retained'), 'Retained content'),
      ]);
      const second = await seed(api, group + ' second', []);
      const third = await seed(api, group + ' third', []);
      const stale = await seed(api, group + ' stale', []);
      const contentId = first.contents[0]?.contentId;
      if (!contentId) throw new Error('Trash journey needs a content.');
      const retained = await read<EditorContent>(api, '/api/admin/contents/' + contentId);
      await pageState(api, first.id, primary, 'published');
      const oldPath = publishedPath(first, primary);
      await enterFromWebsite(page);
      await page.getByRole('checkbox', { name: 'Stay signed in', exact: true }).check();
      await submitSignIn(page, account);
      await enterPages(page);
      await searchPages(page, group);
      await rowAction(page, first, 'Move to trash');
      const confirmation = page.locator('bx-page-lifecycle dialog[open]');
      await expect(confirmation).toContainText('Its contents stay');
      await confirmation.getByRole('button', { name: 'Move to trash', exact: true }).click();
      await expect(listRow(page, first.id)).toHaveCount(0);
      const gone = await request.get(oldPath);
      expect(gone.status()).toBe(410);
      expect(gone.headers()['cache-control']).toContain('no-store');
      expect(await gone.text()).toContain('bx-not-found-page');
      await selectPage(pageList(page)).check();
      await expectSelected(pageList(page), 3);
      // Another authenticated editor wins after selection. The server must name this stale item.
      const changed = await api.put(API + '/api/admin/pages/' + stale.id, { data: change(stale) });
      expect(changed.status(), await changed.text()).toBe(200);
      await bulkAction(pageList(page), 'Move to trash');
      const bulk = pageList(page).locator('bx-dialog dialog[open]');
      await expect(bulk).toHaveCount(1);
      await expect(bulk).toContainText('selected pages (3)');
      await bulk.getByRole('button', { name: 'Move to trash', exact: true }).click();
      const result = pageList(page).locator('bx-list-report');
      await expect(result.locator('.summary')).toContainText('moved to the trash');
      const details = result.getByRole('button', { name: 'Show details', exact: true });
      await expect(details).toBeFocused();
      await details.click();
      await expect(result.locator('dialog[open] li')).toContainText(
        stale.translations[0]?.title ?? 'missing stale title',
      );
      await page.keyboard.press('Escape');
      await expect(details).toBeFocused();
      await expect(listRow(page, second.id)).toHaveCount(0);
      await expect(listRow(page, third.id)).toHaveCount(0);
      // Journey 3 starts here: actual Tab/arrow/Enter navigation only through restore.
      const all = pageList(page).getByRole('tab', { name: /^Pages \(/ });
      await keyboardTo(page, all);
      await page.keyboard.press('ArrowRight');
      const trash = pageList(page).getByRole('tab', { name: /^Trash \(/ });
      await expect(trash).toHaveAttribute('aria-selected', 'true');
      await page.keyboard.press('ArrowLeft');
      await expect(all).toHaveAttribute('aria-selected', 'true');
      await page.keyboard.press('ArrowRight');
      await expect(trash).toHaveAttribute('aria-selected', 'true');
      await expect(pageList(page)).toContainText('Nothing is deleted automatically.');
      await expect(pageList(page).getByLabel('Status', { exact: true })).toHaveCount(0);
      await expect(pageList(page).getByLabel('Language', { exact: true })).toHaveCount(0);
      await expect(
        pageList(page).getByRole('columnheader', { name: 'Status per language', exact: true }),
      ).toHaveCount(0);
      const search = pageList(page).getByRole('searchbox', { name: 'Search pages', exact: true });
      await keyboardTo(page, search);
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type(first.translations[0]?.title ?? group);
      await page.keyboard.press('Enter');
      await expect(listRows(page)).toHaveCount(1);
      const type = pageList(page).getByRole('search').getByLabel('Type', { exact: true });
      await keyboardTo(page, type);
      await type.selectOption('page');
      await expect(type).toHaveValue('page');
      const restore = listRow(page, first.id).getByRole('button', { name: 'Restore', exact: true });
      await keyboardTo(page, restore);
      await page.keyboard.press('Enter');
      await expect(pageList(page).locator('.count')).toBeFocused();
      const restored = await read<AdminLanguageStates>(
        api,
        '/api/admin/pages/' + first.id + '/languages',
      );
      expect(
        restored.languages.every(
          row =>
            row.state ===
            (row.hasTranslation
              ? 'draft'
              : row.locale === unplannedLocales[0]
                ? 'absent'
                : 'not_planned'),
        ),
      ).toBe(true);
      expect((await request.get(oldPath)).status()).toBe(404);
      await keyboardTo(page, trash);
      await page.keyboard.press('ArrowLeft');
      await expect(all).toHaveAttribute('aria-selected', 'true');
      await expect(listRow(page, first.id)).toBeVisible();
      await rowAction(page, first, 'Move to trash');
      await confirmation.getByRole('button', { name: 'Move to trash', exact: true }).click();
      await expect(listRow(page, first.id)).toHaveCount(0);
      const holder = await seed(api, n5Name('address holder'), []);
      const occupied = await api.put(API + '/api/admin/pages/' + holder.id, {
        data: {
          ...change(holder),
          translations: change(first).translations.map(row => ({
            ...row,
            title: holder.translations[0]?.title ?? '',
          })),
        },
      });
      expect(occupied.status(), await occupied.text()).toBe(200);
      await trash.click();
      await expect(trash).toHaveAttribute('aria-selected', 'true');
      await listRow(page, first.id).locator(`a[href*="/content/pages/${first.id}"]`).click();
      await expect(editor(page)).toContainText('This page is in the trash and cannot be edited.');
      await expect(
        editor(page).getByRole('textbox', { name: 'Title', exact: true }),
      ).toBeDisabled();
      await expect(
        page.locator('.page-header').getByRole('button', { name: 'Restore', exact: true }),
      ).toBeVisible();
      await expect(
        page
          .locator('.page-header')
          .getByRole('button', { name: 'Delete permanently', exact: true }),
      ).toBeVisible();
      await page
        .locator('.page-header')
        .getByRole('link', { name: 'Back to Pages', exact: true })
        .click();
      await expect(trash).toHaveAttribute('aria-selected', 'true');
      await listRow(page, first.id).getByRole('button', { name: 'Restore', exact: true }).click();
      const collision = pageList(page).locator('[data-lifecycle-error]:visible');
      await expect(collision).toContainText(oldPath);
      await expect(collision).toContainText(
        holder.translations[0]?.title ?? 'missing holder title',
      );
      expect((await read<EditorPage>(api, '/api/admin/pages/' + first.id)).trashed).toBe(true);
      // Resume using only the remembered cookie, so irreversible deletion really asks for a fresh password.
      const remembered = (await page.context().cookies()).filter(
        cookie => cookie.name === '__Host-bx_remember',
      );
      expect(remembered).toHaveLength(1);
      await page.context().clearCookies();
      await page.context().addCookies(remembered);
      await page.reload();
      await expect(trash).toHaveAttribute('aria-selected', 'true');
      await rowAction(page, first, 'Delete permanently');
      await expect(confirmation).toContainText('Its contents stay in Contents.');
      await confirmation.getByRole('button', { name: 'Delete permanently', exact: true }).click();
      const password = page.getByRole('dialog', { name: 'Confirm your password', exact: true });
      await expect(password).toBeVisible();
      expect((await read<EditorPage>(api, '/api/admin/pages/' + first.id)).trashed).toBe(true);
      await password.getByLabel('Password', { exact: true }).fill(account.password);
      await password.getByRole('button', { name: 'Confirm password', exact: true }).click();
      await expect(listRow(page, first.id)).toHaveCount(0);
      expect((await api.get(API + '/api/admin/pages/' + first.id)).status()).toBe(404);
      expect(await read<EditorContent>(api, '/api/admin/contents/' + contentId)).toMatchObject({
        name: retained.name,
        blocks: retained.blocks,
      });
    } finally {
      await api.dispose();
    }
  });

  test('N5 published address changes confirm both languages, serve exact 301s and stop after withdrawal or takeover', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    resetPublicationLimits();
    const account = createAdmin('n5-address');
    const api = await apiSession(account);
    try {
      const saved = await n5MultilingualPage(api, n5Name('address'), [
        multilingualContent(n5Name('body'), 'Address journey'),
      ]);
      for (const locale of publishedLocales) await pageState(api, saved.id, locale, 'published');
      await signIn(page, account);
      await enterPages(page);
      await searchPages(page, saved.translations[0]?.title ?? '');
      await listRow(page, saved.id).locator(`a.title[href*="/content/pages/${saved.id}"]`).click();
      await expect(
        page.locator('.page-header').getByRole('link', { name: 'Back to Pages', exact: true }),
      ).toBeVisible();
      const slugs = Object.fromEntries(
        publishedLocales.map(locale => [locale, 'n5-new-' + locale + '-' + randomUUID()]),
      );
      for (const locale of publishedLocales) {
        await languageTab(page, locale);
        await editor(page)
          .getByRole('textbox', { name: 'Address segment', exact: true })
          .fill(
            slugs[locale] ??
              (() => {
                throw new Error('Missing new slug.');
              })(),
          );
      }
      const refused = page.waitForResponse(
        answer =>
          answer.request().method() === 'PUT' &&
          new URL(answer.url()).pathname === '/api/admin/pages/' + saved.id,
      );
      await editor(page).getByRole('button', { name: 'Save as draft', exact: true }).click();
      expect((await refused).status()).toBe(409);
      const paths = page.locator('bx-page-path-confirmation dialog[open]');
      for (const locale of publishedLocales) {
        await expect(paths).toContainText(publishedPath(saved, locale));
        await expect(paths).toContainText('/' + locale + '/' + slugs[locale]);
      }
      const accepted = page.waitForResponse(
        answer =>
          answer.status() === 200 &&
          answer.request().method() === 'PUT' &&
          new URL(answer.url()).pathname === '/api/admin/pages/' + saved.id,
      );
      await paths.getByRole('button', { name: 'Confirm', exact: true }).click();
      await accepted;
      for (const locale of publishedLocales) {
        const old = publishedPath(saved, locale);
        const target = '/' + locale + '/' + slugs[locale];
        const answer = await request.get(old, { maxRedirects: 0 });
        expect(answer.status(), old).toBe(301);
        expect(new URL(answer.headers()['location'] ?? '', answer.url()).href).toBe(
          new URL(target, answer.url()).href,
        );
        await languageTab(page, locale);
        const former = editor(page).locator('summary').filter({ hasText: 'Former addresses (1)' });
        await former.click();
        await expect(
          editor(page)
            .locator('bx-accordion-item')
            .filter({ hasText: 'Former addresses (1)' })
            .locator('li'),
        ).toHaveText(old);
      }
      await languageRow(page, primary)
        .getByRole('button', { name: 'Unpublish – ' + LANGUAGE_NAMES[primary], exact: true })
        .click();
      await page
        .locator('bx-language-strip dialog[open]')
        .getByRole('button', { name: 'Confirm', exact: true })
        .click();
      await expect(languageRow(page, primary)).toHaveAttribute('data-state', 'draft');
      expect((await request.get(publishedPath(saved, primary), { maxRedirects: 0 })).status()).toBe(
        404,
      );
      if (secondary === primary) await pageState(api, saved.id, primary, 'published');
      const takeover = await n5MultilingualPage(
        api,
        n5Name('takeover'),
        [multilingualContent(n5Name('takeover body'), 'New current address')],
        {
          translations: change(saved).translations.map(row => ({
            ...row,
            title: n5Name('current owner'),
            slug:
              row.locale === secondary ? row.slug : 'n5-current-' + row.locale + '-' + randomUUID(),
          })),
        },
      );
      await pageState(api, takeover.id, secondary, 'published');
      const current = await request.get(publishedPath(saved, secondary), { maxRedirects: 0 });
      expect(current.status()).toBe(200);
      expect(await current.text()).toContain('New current address');
    } finally {
      await api.dispose();
    }
  });

  test('N5 listing trash preserves public posts without dead topic links; permanent deletion promotes posts with confirmed paths', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    resetPublicationLimits();
    const account = createAdmin('n5-listing');
    const api = await apiSession(account);
    try {
      const listing = await n5MultilingualPage(api, n5Name('listing'), [], {
        type: 'listing',
        listingType: 'blog',
      });
      const post = await n5MultilingualPage(
        api,
        n5Name('post'),
        [multilingualContent(n5Name('post body'), 'Independent post')],
        {
          type: 'post',
          entry: { root: listing.root, parentId: listing.entryId, beforeId: null },
          publishedAt: '2026-01-01T12:00:00Z',
        },
      );
      for (const item of [listing, post]) await pageState(api, item.id, primary, 'published');
      await signIn(page, account);
      await enterPages(page);
      await searchPages(page, listing.translations[0]?.title ?? '');
      await rowAction(page, listing, 'Move to trash');
      await page
        .locator('bx-page-lifecycle dialog[open]')
        .getByRole('button', { name: 'Move to trash', exact: true })
        .click();
      await expect(listRow(page, listing.id)).toHaveCount(0);
      expect((await request.get(publishedPath(listing, primary))).status()).toBe(404);
      const postPath = publishedPath(post, primary);
      expect((await request.get(postPath)).status()).toBe(200);
      const publicPost = await read<PublishedContentPage>(request, '/api/pages' + postPath);
      expect(publicPost.breadcrumbs.some(row => row.path === publishedPath(listing, primary))).toBe(
        false,
      );
      expect(publicPost.listingPath).toBeNull();
      await page.goto(publishedPath(post, primary));
      await expect(
        page.locator(
          `a[href^="${publishedPath(listing, primary)}/category/"], a[href^="${publishedPath(listing, primary)}/tag/"]`,
        ),
      ).toHaveCount(0);
      await page.goto(
        REAL_ADMIN +
          'content/pages?status=trash&search=' +
          encodeURIComponent(listing.translations[0]?.title ?? ''),
      );
      await pageList(page)
        .getByRole('tab', { name: /^Trash \(/ })
        .click();
      await listRow(page, listing.id).getByRole('button', { name: 'Restore', exact: true }).click();
      await expect(listRow(page, listing.id)).toHaveCount(0);
      expect(
        (
          await read<AdminLanguageStates>(api, '/api/admin/pages/' + listing.id + '/languages')
        ).languages.every(
          row =>
            row.state ===
            (row.hasTranslation
              ? 'draft'
              : row.locale === unplannedLocales[0]
                ? 'absent'
                : 'not_planned'),
        ),
      ).toBe(true);
      await lifecycle(api, listing.id, 'trash');
      await page.reload();
      await rowAction(page, listing, 'Delete permanently');
      await page
        .locator('bx-page-lifecycle dialog[open]')
        .getByRole('button', { name: 'Delete permanently', exact: true })
        .click();
      const paths = page.locator('bx-page-path-confirmation dialog[open]');
      await expect(paths).toContainText(postPath);
      const promoted =
        '/' + primary + '/' + post.translations.find(row => row.locale === primary)?.slug;
      await expect(paths).toContainText(promoted);
      await paths.getByRole('button', { name: 'Confirm', exact: true }).click();
      await expect(listRow(page, listing.id)).toHaveCount(0);
      const moved = await read<EditorPage>(api, '/api/admin/pages/' + post.id);
      expect(publishedPath(moved, primary)).toBe(promoted);
      expect((await request.get(promoted)).status()).toBe(200);
      const allPages = pageList(page).getByRole('tab', { name: /^Pages \(/ });
      await allPages.click();
      // Every tab has a search field of its own; what is typed into the one that goes is lost.
      await expect(allPages).toHaveAttribute('aria-selected', 'true');
      await searchPages(page, post.translations[0]?.title ?? '');
      await rowAction(page, post, 'Move to trash');
      await page
        .locator('bx-page-lifecycle dialog[open]')
        .getByRole('button', { name: 'Move to trash', exact: true })
        .click();
      await expect(listRow(page, post.id)).toHaveCount(0);
      const gone = await request.get(promoted);
      expect(gone.status()).toBe(410);
      expect(gone.headers()['cache-control']).toContain('no-store');
      expect(await gone.text()).toContain('bx-not-found-page');
      await pageList(page)
        .getByRole('tab', { name: /^Trash \(/ })
        .click();
      await listRow(page, post.id).getByRole('button', { name: 'Restore', exact: true }).click();
      await expect(listRow(page, post.id)).toHaveCount(0);
      expect(
        (
          await read<AdminLanguageStates>(api, '/api/admin/pages/' + post.id + '/languages')
        ).languages.every(
          row =>
            row.state ===
            (row.hasTranslation
              ? 'draft'
              : row.locale === unplannedLocales[0]
                ? 'absent'
                : 'not_planned'),
        ),
      ).toBe(true);
    } finally {
      await api.dispose();
    }
  });

  test('N5 permission snapshots hide delete and publish controls; an unauthorized server session cannot change pages', async ({
    page,
  }) => {
    resetPublicationLimits();
    const account = createAdmin('n5-controls');
    const api = await apiSession(account);
    const restricted = createAdmin('n5-refused');
    sql('UPDATE app_user SET profiles = ? WHERE email = ?', '["ROLE_CONTACT"]', restricted.email);
    const denied = await apiSession(restricted);
    try {
      const saved = await seed(api, n5Name('permissions'), []);
      // The fixed profiles grant delete/publish together. Project the two narrower /me snapshots
      // for screen coverage; authorization below uses an actual restricted server session.
      let removed = ['page.delete'];
      await page.route('**/api/me', async route => {
        const answer = await route.fetch();
        const body = (await answer.json()) as { permissions?: string[] };
        if (body.permissions)
          body.permissions = body.permissions.filter(value => !removed.includes(value));
        await route.fulfill({ response: answer, json: body });
      });
      await signIn(page, account);
      await page.reload();
      await enterPages(page);
      await searchPages(page, saved.translations[0]?.title ?? '');
      await listRow(page, saved.id).getByRole('checkbox').check();
      expect(await reachableActions(pageList(page))).toEqual(['Publish', 'Unpublish']);
      await expect(pageList(page).getByRole('tab', { name: /^Trash \(/ })).toHaveCount(0);
      await listRow(page, saved.id)
        .getByRole('button', { name: /^Actions for / })
        .click();
      await expect(page.getByRole('menuitem', { name: 'Move to trash', exact: true })).toHaveCount(
        0,
      );
      await page.keyboard.press('Escape');
      removed = ['page.publish'];
      await page.reload();
      await listRow(page, saved.id).getByRole('checkbox').check();
      expect(await reachableActions(pageList(page))).toEqual(['Move to trash']);
      removed = ['page.publish', 'page.delete'];
      await page.reload();
      await expect(listRow(page, saved.id)).toBeVisible();
      await expect(pageList(page).getByRole('checkbox')).toHaveCount(0);
      await expect(bulkBar(pageList(page))).toHaveCount(0);
      for (const action of ['trash', 'restore']) {
        expect(
          (
            await denied.post(API + '/api/admin/pages/' + saved.id + '/' + action, {
              data: { version: saved.version, publicationRevision: saved.publicationRevision },
            })
          ).status(),
        ).toBe(403);
      }
      expect(
        (
          await denied.delete(API + '/api/admin/pages/' + saved.id, {
            data: { version: saved.version, publicationRevision: saved.publicationRevision },
          })
        ).status(),
      ).toBe(403);
      expect(
        (
          await denied.post(API + '/api/admin/pages/bulk', {
            data: {
              action: 'withdraw',
              items: [
                {
                  id: saved.id,
                  version: saved.version,
                  publicationRevision: saved.publicationRevision,
                },
              ],
            },
          })
        ).status(),
      ).toBe(403);
      expect((await read<EditorPage>(api, '/api/admin/pages/' + saved.id)).trashed).toBe(false);
    } finally {
      await denied.dispose();
      await api.dispose();
    }
  });
});
