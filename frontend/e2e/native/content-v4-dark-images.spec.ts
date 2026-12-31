import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type APIRequestContext, expect } from '@playwright/test';

import { type AdminLanguageStates } from '../../libs/core/contexts/content/api/admin/content-languages';
import {
  type EditorContent,
  type EditorPage,
} from '../../libs/core/contexts/content/api/admin/editor-pages';
import { type PublicationCheck } from '../../libs/core/contexts/content/api/publication-references';
import { type MediaAsset } from '../../libs/core/contexts/media/api/admin/media';
import { KNOWN_LOCALES } from '../../libs/core/i18n/src';
import { gotoHydrated, siteAppearanceItem, test } from '../helpers/browser';
import { expectColdDarkImages } from '../helpers/dark-images';
import { VIEWPORT_HEIGHT } from '../helpers/layout';
import { layoutShiftImage } from '../helpers/layout-shift-content';
import {
  availableModule,
  readModuleStates,
  setModuleActive,
  skipUnavailableModule,
} from '../helpers/modules';
import { resetLimits } from '../helpers/native';
import { API, apiSession, createAdmin, REAL_ADMIN, RUN, signIn } from '../helpers/real-admin';
import { FIRST_LOCALE } from '../helpers/site-languages';
import { SITE_NAME } from '../helpers/site-values';

const locale =
  KNOWN_LOCALES.find(locale => locale === FIRST_LOCALE) ??
  (() => {
    throw new Error('No enabled image fixture language.');
  })();
const texts = JSON.parse(
  readFileSync(join(__dirname, '../../libs/core/i18n', locale, 'core.json'), 'utf8'),
) as {
  appearance: { light: string; dark: string; system: string };
};

async function read<T>(api: APIRequestContext, path: string): Promise<T> {
  const response = await api.get(API + path);
  expect(response.status(), await response.text()).toBe(200);
  return response.json() as Promise<T>;
}

async function publish(api: APIRequestContext, id: string): Promise<void> {
  const path = '/api/admin/pages/' + id;
  const states = await read<AdminLanguageStates>(api, path + '/languages');
  const language = states.languages.find(row => row.locale === locale);
  if (!language) throw new Error('Missing enabled language state');
  const check = await read<PublicationCheck>(api, path + '/publication-check?locale=' + locale);
  const response = await api.post(API + path + '/languages/' + locale + '/state', {
    data: {
      to: 'published',
      revision: language.version,
      checkRevision: check.checkRevisions?.[locale],
    },
  });
  expect(response.status(), await response.text()).toBe(200);
}

test('all four dark image placements survive editing and publishing and follow the page scheme without resizing', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  resetLimits();
  const account = createAdmin('dark-images');
  const api = await apiSession(account);
  const media: string[] = [];
  let pageId: string | undefined;
  let contentId: string | undefined;
  const slug = 'dark-images-' + RUN;
  let blogActive: boolean | undefined;
  try {
    const blog = availableModule(await readModuleStates(api, API), test.info(), 'blog');
    if (blog === undefined) {
      skipUnavailableModule(test.info(), 'blog');
      return;
    }
    blogActive = blog.active;
    await setModuleActive(api, API, 'blog', true);
    const light = await layoutShiftImage(api, id => media.push(id));
    const dark = await layoutShiftImage(api, id => media.push(id), 'forest');
    const pair = { media: light, darkMedia: dark };
    const create = await api.post(API + '/api/admin/pages', {
      data: {
        type: 'listing',
        listingType: 'news',
        entry: { root: 'nav:main', parentId: null, beforeId: null },
        translations: [
          {
            locale,
            title: 'Dark images',
            slug,
            slugAutomatic: false,
            excerpt: '',
            seoTitle: 'Colour-aware figures',
            metaDescription: 'Figures that follow the page scheme.',
            noindex: false,
            nofollow: false,
          },
        ],
        teaserMediaId: null,
        visibleFrom: null,
        visibleUntil: null,
        publishedAt: null,
        contents: [
          {
            new: {
              name: 'Dark image examples',
              type: 'section',
              blocks: ['image', 'textImage', 'gallery', 'text'].map(type => ({
                id: randomUUID(),
                type,
                version: type === 'text' ? 1 : 2,
                shared: type === 'text' ? {} : type === 'gallery' ? { images: [pair, pair] } : pair,
                translations: {
                  [locale]:
                    type === 'text'
                      ? { body: 'Rich-text figure.' }
                      : type === 'gallery'
                        ? {
                            images: [{ alt: 'First paired image' }, { alt: 'Second paired image' }],
                          }
                        : {
                            alt: 'Shared description',
                            ...(type === 'textImage' ? { body: 'Text' } : {}),
                          },
                },
                omittedIn: [],
              })),
            },
          },
        ],
      },
    });
    expect(create.status(), await create.text()).toBe(201);
    const saved = (await create.json()) as EditorPage;
    pageId = saved.id;
    contentId = saved.contents[0]?.contentId;
    if (contentId === undefined) throw new Error('Missing saved content.');
    await signIn(page, account);
    await page.goto(REAL_ADMIN + 'content/pages/' + saved.id);
    const toggle = page.locator(
      'bx-page-content-section header button[aria-controls^="page-content-"]',
    );
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
    const imageBlock = page.locator('bx-block-editor li[data-type="image"]');
    const choose = async (id: string): Promise<void> => {
      const picker = page.locator('bx-media-picker dialog[open]');
      await expect(picker).toHaveCount(1);
      await picker
        .getByRole('searchbox', { name: 'Search images', exact: true })
        .fill('layout-shift-' + RUN);
      await picker
        .locator('li[data-media-id="' + id + '"]')
        .getByRole('button', { name: 'Use image', exact: true })
        .click();
    };
    const darkControl = imageBlock.locator('[aria-label="Image for dark scheme"]');
    await expect(darkControl).toContainText('Optional image for the dark scheme');
    await darkControl.getByRole('button', { name: 'Remove', exact: true }).click();
    await darkControl
      .getByRole('button', { name: 'Choose from the media library', exact: true })
      .click();
    await choose(dark);
    await expect(
      imageBlock.getByRole('textbox', { name: 'Alternative text', exact: true }),
    ).toHaveValue('Shared description');
    const bodyEditor = page.locator('bx-block-editor li[data-type="text"] bx-blog-body-editor');
    const bodySource = bodyEditor.getByRole('textbox', { name: 'Text', exact: true });
    await expect(bodySource).toHaveValue('Rich-text figure.');
    await bodyEditor.getByRole('button', { name: 'Insert image', exact: true }).click();
    await choose(light);
    const options = page.getByRole('dialog', {
      name: 'Image options',
      exact: true,
    });
    await options.getByLabel('Alternative text', { exact: true }).fill('Shared rich figure');
    await options.getByLabel('Caption (optional)', { exact: true }).fill('One shared caption');
    await options
      .getByRole('group', { name: 'Image for dark scheme', exact: true })
      .getByRole('button', {
        name: 'Choose from the media library',
        exact: true,
      })
      .click();
    await choose(dark);
    await options.getByRole('button', { name: 'Insert', exact: true }).click();
    await expect(bodySource).toHaveValue(new RegExp('"darkId":"' + dark + '"'));
    const save = page.waitForResponse(
      response =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === '/api/admin/pages/' + saved.id,
    );
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    expect((await save).status()).toBe(200);
    const stored = await read<EditorContent>(api, '/api/admin/contents/' + contentId);
    const markdown = stored.blocks.find(block => block.type === 'text')?.translations[locale]?.[
      'body'
    ];
    expect(markdown).toContain('"id":"' + light + '"');
    expect(markdown).toContain('"darkId":"' + dark + '"');
    await publish(api, saved.id);

    if (baseURL === undefined) throw new Error('The public base URL is missing.');
    await expectColdDarkImages(
      browser,
      new URL('/' + locale + '/' + slug, baseURL).href,
      light,
      dark,
    );

    await page.context().clearCookies({ name: 'bx_scheme' });
    await page.emulateMedia({ colorScheme: 'dark' });
    await gotoHydrated(page, '/' + locale + '/' + slug);
    const expectedTitle =
      'Colour-aware figures' + (SITE_NAME.trim() === '' ? '' : ` · ${SITE_NAME}`);
    await expect(page).toHaveTitle(expectedTitle);
    await expect(page.locator('head meta[name="description"]')).toHaveAttribute(
      'content',
      'Figures that follow the page scheme.',
    );
    const ssr = await page.request.get('/' + locale + '/' + slug);
    expect(ssr.status()).toBe(200);
    const head = await ssr.text();
    const serializedTitle = expectedTitle
      .replaceAll('&', '&amp;')
      .replaceAll('\u00a0', '&nbsp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
    expect(head).toContain(`<title>${serializedTitle}</title>`);
    expect(head).toMatch(
      /<meta[^>]+name="description"[^>]+content="Figures that follow the page scheme\."/,
    );
    const images = page.locator('bx-blocks img');
    await expect(images).toHaveCount(5);
    const richImage = page.locator('bx-rich-text figure img');
    await expect(richImage).toHaveAttribute('alt', 'Shared rich figure');
    await expect(page.locator('bx-rich-text figcaption')).toHaveText('One shared caption');
    for (const image of await images.all()) await image.scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        images.evaluateAll(nodes =>
          nodes.every(
            node => node instanceof HTMLImageElement && node.complete && node.naturalWidth > 0,
          ),
        ),
      )
      .toBe(true);
    for (const width of [390, 1024, 1440]) {
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      const dimensions = await images.evaluateAll(nodes =>
        nodes.map(node => [node.clientWidth, node.clientHeight]),
      );
      for (const scheme of ['dark', 'light', 'dark'] as const) {
        const item = await siteAppearanceItem(page, texts.appearance[scheme]);
        await item.click();
        await expect(item).not.toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('data-scheme', scheme);
        const expected = scheme === 'dark' ? dark : light;
        await expect
          .poll(() =>
            images.evaluateAll(
              (nodes, expected) =>
                nodes.every(
                  node =>
                    node instanceof HTMLImageElement &&
                    node.complete &&
                    node.currentSrc.includes(expected),
                ),
              expected,
            ),
          )
          .toBe(true);
        expect(
          await images.evaluateAll(nodes =>
            nodes.map(node => [node.clientWidth, node.clientHeight]),
          ),
        ).toEqual(dimensions);
        await expect(images.first()).toHaveAttribute('alt', 'Shared description');
      }
    }
    await (await siteAppearanceItem(page, texts.appearance.system)).click();
    await page.emulateMedia({ colorScheme: 'light' });
    await expect
      .poll(() => images.first().evaluate(node => (node as HTMLImageElement).currentSrc))
      .toContain(light);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect
      .poll(() => images.first().evaluate(node => (node as HTMLImageElement).currentSrc))
      .toContain(dark);
  } finally {
    try {
      if (pageId) {
        const page = await read<EditorPage>(api, '/api/admin/pages/' + pageId);
        const trash = await api.post(API + '/api/admin/pages/' + pageId + '/trash', {
          data: { publicationRevision: page.publicationRevision, version: page.version },
        });
        expect(trash.status(), await trash.text()).toBe(200);
        const trashed = await read<EditorPage>(api, '/api/admin/pages/' + pageId);
        const removed = await api.delete(API + '/api/admin/pages/' + pageId, {
          data: { publicationRevision: trashed.publicationRevision, version: trashed.version },
        });
        expect(removed.status(), await removed.text()).toBe(200);
      }
      if (contentId) {
        const path = '/api/admin/contents/' + contentId;
        const content = await read<EditorContent>(api, path);
        const trash = await api.post(API + path + '/trash', { data: { version: content.version } });
        expect(trash.status(), await trash.text()).toBe(200);
        const trashed = await read<EditorContent>(api, path);
        const removed = await api.delete(API + path, { data: { version: trashed.version } });
        expect(removed.status(), await removed.text()).toBe(200);
      }
      for (const id of media) {
        const asset = await read<MediaAsset>(api, '/api/admin/media/' + id);
        const trash = await api.post(API + '/api/admin/media/' + id + '/trash', {
          data: { version: asset.version },
        });
        expect(trash.status(), await trash.text()).toBe(200);
        const trashed = await read<MediaAsset>(api, '/api/admin/media/' + id);
        const removed = await api.delete(
          API + '/api/admin/media/' + id + '?version=' + trashed.version,
          { headers: { 'Content-Type': 'application/json' } },
        );
        expect(removed.status(), await removed.text()).toBe(204);
      }
    } finally {
      try {
        if (blogActive !== undefined) await setModuleActive(api, API, 'blog', blogActive);
      } finally {
        await api.dispose();
      }
    }
  }
});
