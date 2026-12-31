import { type APIRequestContext, expect, type Page } from '@playwright/test';

import { type AdminBlogPage } from '../../libs/core/contexts/blog/api/admin/blog';
import { type AdminNavigation } from '../../libs/core/contexts/content/api/navigation';
import { type MediaAsset } from '../../libs/core/contexts/media/api/admin/media';
import { type OperatorAdmin } from '../../libs/core/contexts/website/api/admin/operator';
import {
  type ContentSettings,
  type IdentitySettings,
} from '../../libs/core/contexts/website/api/admin/settings';
import { LEGAL_PAGES, pageSegments } from '../../libs/core/i18n/src/legal-slugs';
import { KNOWN_LOCALES, type Locale } from '../../libs/core/i18n/src/locales';
import { measureReflow } from '../../libs/core/testing/reflow-measure';
import { relayRequest } from '../../libs/core/testing/relay-request';
import { gotoHydrated, test } from '../helpers/browser';
import { expectConsentLayout } from '../helpers/consent-layout';
import { settled, watchRequests } from '../helpers/layout';
import { delayLayoutAssets, formatLayoutShift, measureLayoutShift } from '../helpers/layout-shift';
import { layoutShiftImage, layoutShiftPages } from '../helpers/layout-shift-content';
import { state } from '../helpers/managed-pages';
import {
  availableModule,
  readModuleStates,
  requireModules,
  setModuleActive,
  skipUnavailableModule,
} from '../helpers/modules';
import { OPERATOR_FIXTURE } from '../helpers/operator';
import { API, apiSession, createAdmin, RUN, SITE_ORIGIN } from '../helpers/real-admin';

async function enlargedText(page: Page, width = 320): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('html{font-size:200% !important}');
    document.adoptedStyleSheets = [sheet];
  });
  watchRequests(page);
}

async function expectReflow(page: Page, label: string): Promise<void> {
  await settled(page, { animationFrames: true });
  const { scrollWidth, innerWidth, deepest, overflowing } = await page
    .locator('html')
    .evaluate(measureReflow);
  expect(
    scrollWidth,
    `${label}: scrollWidth against innerWidth; deepest overflow: ${JSON.stringify(deepest)}; ` +
      `top 5 unfiltered overflow candidates: ${JSON.stringify(overflowing)}`,
  ).toBe(innerWidth);
}

/** Mirror contactLabels: 'icons' in the real footer without changing the project's default shell options. */
async function contactIcons(page: Page): Promise<void> {
  await page.locator('bx-public-footer bx-operator-block').evaluate(block => {
    const source = document.querySelector('bx-public-header bx-icon');
    if (!source) throw new Error('The icon fixture is missing.');
    block.classList.add('icon-labels');
    for (const label of block.querySelectorAll('dt')) {
      const icon = source.cloneNode(true) as Element;
      for (const attribute of label.getAttributeNames()) {
        if (attribute.startsWith('_ngcontent-')) icon.setAttribute(attribute, '');
      }
      icon.setAttribute('aria-hidden', 'true');
      label.prepend(icon);
    }
  });
}

test.describe('production CLS and long-contact reflow', { tag: '@starter-demo' }, () => {
  // Override fullyParallel: share and restore one fixture without skipping tests after a failure.
  test.describe.configure({ mode: 'default' });

  let client: APIRequestContext | undefined;
  let originalOperator: Record<string, unknown> | undefined;
  let originalIdentity: IdentitySettings | undefined;
  let originalContactModule: boolean | undefined;
  const fixtures: { label: string; path: string }[] = [];
  let mediaId: string | undefined;
  const owners: string[] = [];
  const contents: string[] = [];
  const paths: Partial<Record<'page' | 'post', Partial<Record<Locale, string>>>> = {};
  const demoPaths: Partial<Record<Locale, string[]>> = {};
  const compound = 'Verbraucherstreitbeilegungsverfahren';
  const headers = { Origin: SITE_ORIGIN, 'Content-Type': 'application/json' };
  const developerCredit = {
    developerCompany: 'Layout Measurement Agency ' + RUN,
    developerUrl: 'https://agency.example.org',
    developerEmail: 'agency@example.org',
    developerPhone: '+49 30 555 01 42',
  };

  async function setOperator(
    request: APIRequestContext,
    values: Partial<OperatorAdmin>,
  ): Promise<void> {
    if (!client || !originalOperator) throw new Error('The operator fixture is missing.');
    const fixture: OperatorAdmin = { ...OPERATOR_FIXTURE, ...developerCredit, ...values };
    const saved = await client.put(API + '/api/admin/operator', {
      // Do not inherit optional contacts, addresses or legal-form fields from a preceding admin journey.
      data: fixture,
    });
    expect(saved.status(), await saved.text()).toBe(200);
    // SSR may still hold the previous public operator for 60 seconds.
    await expect
      .poll(
        async () => {
          const html = await (await request.get('/de/impressum')).text();
          return {
            credit: html.includes(developerCredit.developerCompany),
            // Match the entire href: the baseline URL is also a prefix of the long reflow URL.
            url: html.includes(`href="${fixture.developerUrl}"`),
            name: html.includes(fixture.legalName),
          };
        },
        { timeout: 90_000, message: 'The production SSR page uses the saved operator fixture' },
      )
      .toEqual({ credit: true, url: true, name: true });
  }

  test.beforeAll(async ({ request }) => {
    test.setTimeout(120_000);
    await requireModules(request, test.info(), ['blog'], API);
    client = await apiSession(createAdmin('layout-shift'));
    const contact = availableModule(await readModuleStates(client, API), test.info(), 'contact');
    if (contact === undefined) {
      skipUnavailableModule(test.info(), 'contact');
      return;
    }
    originalContactModule = contact.active;
    await setModuleActive(client, API, 'contact', true);
    const operator = await client.get(API + '/api/admin/operator');
    expect(operator.status(), await operator.text()).toBe(200);
    originalOperator = (await operator.json()) as Record<string, unknown>;
    const identity = await client.get(API + '/api/admin/settings/identity');
    expect(identity.status(), await identity.text()).toBe(200);
    originalIdentity = (await identity.json()) as IdentitySettings;
    const savedIdentity = await client.put(API + '/api/admin/settings/identity', {
      data: {
        siteName: 'Layout measurement',
        defaultLocale: 'en',
        locales: KNOWN_LOCALES,
        // Measure the project's default faces, independently of a preceding admin typeface journey.
        theme: { seeds: { primary: null, secondary: null, tertiary: null }, fontPreset: null },
        accountHeaderLink: true,
      } satisfies IdentitySettings,
    });
    expect(savedIdentity.status(), await savedIdentity.text()).toBe(200);
    const baseline = (await savedIdentity.json()) as IdentitySettings;
    expect(baseline.theme.fontPreset).toBeNull();
    expect(baseline.defaultLocale).toBe('en');
    expect(baseline.locales).toEqual(KNOWN_LOCALES);
    await setOperator(request, {});

    const initial = await state(client);
    // Include published demo content, never drafts or unrelated application routes.
    const publishedIds = new Set<string>();
    let lastPage = 1;
    for (let page = 1; page <= lastPage; page += 1) {
      const response = await client.get(API + '/api/admin/blog/posts', {
        params: { status: 'published', page },
      });
      expect(response.status(), await response.text()).toBe(200);
      const posts = (await response.json()) as AdminBlogPage;
      for (const post of posts.items) {
        if (post.publicationState === 'published') publishedIds.add(post.id);
      }
      lastPage = posts.pages;
    }
    for (const locale of KNOWN_LOCALES) {
      demoPaths[locale] = (initial.pages ?? []).flatMap(page => {
        const path = page.paths[locale];
        return page.contentId && publishedIds.has(page.contentId) && path
          ? [`/${locale}/${path.replace(/^\/+/, '')}`]
          : [];
      });
    }

    for (const kind of ['page', 'post'] as const) {
      const current = await state(client);
      const titles = Object.fromEntries(
        KNOWN_LOCALES.map(locale => [locale, `Layout ${kind} ${locale} ${RUN} ${compound}`]),
      );
      const created = await client.post(API + '/api/admin/pages', {
        headers,
        data: {
          revision: current.revision,
          routesRevision: current.routesRevision,
          kind: 'page',
          labels: titles,
          parentId: null,
          visible: false,
          newTab: false,
          page: {
            slugs: Object.fromEntries(
              KNOWN_LOCALES.map(locale => [locale, { slug: '', automatic: true }]),
            ),
            contentMode: 'new',
          },
          content: {
            kind,
            status: 'draft',
            publishedAt: null,
            teaserMediaId: null,
            translations: KNOWN_LOCALES.map(locale => ({
              locale,
              title: titles[locale],
              slug: `layout-${kind}-${locale}-${RUN}`,
              excerpt: compound,
              bodyMarkdown: `## ${compound}\n\n${compound}`,
              seoTitle: null,
              metaDescription: null,
              noindex: false,
              nofollow: false,
            })),
          },
        },
      });
      expect(created.status(), await created.text()).toBe(200);
      const next = (await created.json()) as AdminNavigation;
      const ownerId = next.selectedId;
      if (!ownerId) throw new Error('The managed fixture owner is missing.');
      owners.push(ownerId);
      const contentId = next.pages?.find(row => row.ownerId === ownerId)?.contentId;
      if (!contentId) throw new Error('The managed fixture content is missing.');
      contents.push(contentId);
      const published = await client.post(API + `/api/admin/blog/posts/${contentId}/publish`, {
        headers,
        data: {},
      });
      expect(published.status(), await published.text()).toBe(200);
      const managed = (await state(client)).pages?.find(row => row.ownerId === ownerId);
      paths[kind] = Object.fromEntries(
        KNOWN_LOCALES.map(locale => {
          const path = managed?.paths[locale];
          if (!path) throw new Error(`The managed ${kind} has no ${locale} public path.`);
          return [locale, `/${locale}/${path.replace(/^\/+/, '')}`];
        }),
      );
    }

    const image = await layoutShiftImage(client, id => {
      mediaId = id;
    });
    for (const [index, target] of layoutShiftPages(image).entries()) {
      if (!target.blocks) continue;
      const current = await state(client);
      const titles = {
        en: `Layout measurement ${index} ${RUN}`,
        de: `Layoutmessung ${index} ${RUN}`,
      };
      const created = await client.post(API + '/api/admin/pages', {
        headers,
        data: {
          revision: current.revision,
          routesRevision: current.routesRevision,
          kind: 'page',
          labels: titles,
          parentId: null,
          visible: true,
          newTab: false,
          page: {
            slugs: { en: { slug: '', automatic: true }, de: { slug: '', automatic: true } },
            contentMode: 'new',
          },
          content: {
            kind: 'page',
            status: 'draft',
            publishedAt: null,
            teaserMediaId: image,
            blocks: target.blocks,
            translations: (['en', 'de'] as const).map(locale => ({
              locale,
              title: titles[locale],
              slug: `layout-content-${index}-${RUN}`,
              excerpt: titles[locale],
              bodyMarkdown: '',
              seoTitle: null,
              metaDescription: null,
              noindex: false,
              nofollow: false,
            })),
          },
        },
      });
      expect(created.status(), await created.text()).toBe(200);
      const next = (await created.json()) as AdminNavigation;
      const ownerId = next.selectedId ?? undefined;
      const contentId = next.pages?.find(row => row.ownerId === ownerId)?.contentId ?? undefined;
      if (!ownerId || !contentId) throw new Error('The managed Page fixture is missing.');
      owners.push(ownerId);
      contents.push(contentId);
      const fixture = { label: target.label, path: '' };
      fixtures.push(fixture);
      const published = await client.post(API + `/api/admin/blog/posts/${contentId}/publish`, {
        headers,
        data: {},
      });
      expect(published.status(), await published.text()).toBe(200);
      const managed = (await state(client)).pages?.find(row => row.ownerId === ownerId);
      const path = managed?.paths.de;
      if (!path) throw new Error('The managed Page has no German public path.');
      // The record already includes parent segments; only the public locale prefix is missing.
      fixture.path = '/de/' + path.replace(/^\/+/, '');
    }
  });

  test.afterAll(async () => {
    if (!client) return;
    try {
      for (const ownerId of [...owners].reverse()) {
        const current = await state(client);
        const removed = await client.delete(API + '/api/admin/pages/' + ownerId, {
          headers,
          params: {
            revision: String(current.revision),
            routesRevision: current.routesRevision ?? '',
            confirm: 'true',
            confirmPaths: 'true',
            confirmMembershipRemoval: 'true',
          },
        });
        expect(removed.status(), await removed.text()).toBe(204);
      }
      for (const contentId of [...contents].reverse()) {
        // Permanent deletion is only possible from the trash (#1770).
        const post = API + '/api/admin/blog/posts/' + contentId;
        const detail = (await (await client.get(post)).json()) as { version: number };
        const trashed = await client.post(post + '/trash', {
          headers,
          data: { version: detail.version },
        });
        expect(trashed.status(), await trashed.text()).toBe(200);
        const removed = await client.delete(post, { headers });
        expect(removed.status(), await removed.text()).toBe(204);
      }
      if (mediaId) {
        const path = API + '/api/admin/media/' + mediaId;
        let media = (await (await client.get(path)).json()) as MediaAsset;
        if (!media.trashed) {
          const trashed = await client.post(path + '/trash', {
            headers,
            data: { version: media.version },
          });
          expect(trashed.status(), await trashed.text()).toBe(200);
          media = (await (await client.get(path)).json()) as MediaAsset;
        }
        const removed = await client.delete(path, { headers, params: { version: media.version } });
        expect(removed.status(), await removed.text()).toBe(204);
      }
    } finally {
      try {
        if (originalOperator) {
          const restored = await client.put(API + '/api/admin/operator', {
            data: originalOperator,
          });
          expect(restored.status(), await restored.text()).toBe(200);
        }
      } finally {
        try {
          if (originalIdentity) {
            const restored = await client.put(API + '/api/admin/settings/identity', {
              data: originalIdentity,
            });
            expect(restored.status(), await restored.text()).toBe(200);
          }
        } finally {
          try {
            if (originalContactModule !== undefined) {
              await setModuleActive(client, API, 'contact', originalContactModule);
            }
          } finally {
            await client.dispose();
          }
        }
      }
    }
  });

  test('emergency text wrapping stops at sm and excludes technical rich text', async ({ page }) => {
    await gotoHydrated(page, '/en/contact');
    const labels = [
      'main bx-page-head .lead',
      'main bx-page-head .eyebrow',
      'main bx-button .text',
      'main bx-checkbox .multiline .text',
    ];
    for (const width of [639, 640, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      for (const selector of labels) {
        await expect(page.locator(selector).first(), `${selector} at ${width} px`).toHaveCSS(
          'overflow-wrap',
          width < 640 ? 'anywhere' : 'normal',
        );
      }
    }

    const path = paths.page?.en;
    if (!path) throw new Error('The English managed Page path is missing.');
    await gotoHydrated(page, path);
    const body = page.locator('main bx-rich-text .body').first();
    await body.evaluate(node => {
      const paragraph = document.createElement('p');
      paragraph.textContent = 'UnbrokenRunningText';
      for (const tag of ['code', 'kbd']) {
        const technical = document.createElement(tag);
        technical.textContent = 'unbroken_token';
        paragraph.append(technical);
      }
      node.append(paragraph);
      const list = document.createElement('ul');
      const item = document.createElement('li');
      const table = document.createElement('table');
      const cell = table.insertRow().insertCell();
      const cellText = document.createElement('p');
      cellText.textContent = 'UnbrokenTableText';
      cell.append(cellText);
      item.append(table);
      list.append(item);
      node.append(list);
      const pre = document.createElement('pre');
      pre.textContent = 'unbroken_preformatted_token';
      node.append(pre);
    });
    for (const width of [639, 640, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(body.locator('h2').first()).toHaveCSS(
        'overflow-wrap',
        width < 640 ? 'anywhere' : 'normal',
      );
      await expect(body.locator(':scope > p').last()).toHaveCSS(
        'overflow-wrap',
        width < 640 ? 'anywhere' : 'normal',
      );
      for (const tag of ['code', 'kbd', 'pre', 'table']) {
        await expect(body.locator(tag).last()).toHaveCSS('overflow-wrap', 'normal');
      }
      await expect(body.locator('td').last()).toHaveCSS('overflow-wrap', 'break-word');
      await expect(body.locator('table p').last()).toHaveCSS('overflow-wrap', 'break-word');
    }
  });

  test('operator navigation labels wrap in the phone menu at 320 px and 200% text', async ({
    page,
  }) => {
    await enlargedText(page);
    await gotoHydrated(page, '/en/contact');
    await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    const navigation = page.getByRole('dialog').locator('bx-navigation');
    const link = navigation.locator('a').first();
    await expect(link).toBeVisible();
    await link.evaluate((node, label) => {
      node.textContent = label;
    }, compound.repeat(3));
    await expect(link).toHaveCSS('white-space', 'normal');
    await expect(link).toHaveCSS('overflow-wrap', 'anywhere');
    expect(await navigation.evaluate(node => node.scrollWidth)).toBe(
      await navigation.evaluate(node => node.clientWidth),
    );
    await expectReflow(page, 'phone navigation with a long operator label at 200% text');
  });

  test.beforeEach(async ({ page }) => {
    await page.route('**/api/**', route => relayRequest(route, API, true));
  });
  test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }));

  test.describe('CLS', () => {
    test.beforeAll(async ({ request }) => {
      test.setTimeout(120_000);
      await setOperator(request, {});
    });

    test('cookie notice enhancement reserves its size without a layout shift', async ({
      page,
    }, testInfo) => {
      if (!client) throw new Error('The layout settings client is missing.');
      const response = await client.get(API + '/api/admin/settings/content');
      expect(response.status()).toBe(200);
      const settings = (await response.json()) as ContentSettings;
      const { termsAvailable: _termsAvailable, ...legal } = settings.legal;
      const restore = {
        ...settings,
        legal,
        cookieNotice: {
          enabled: settings.cookieNotice?.enabled ?? false,
          texts: settings.cookieNotice?.texts ?? {},
        },
      };
      try {
        const enabled = await client.put(API + '/api/admin/settings/content', {
          headers,
          data: { ...restore, cookieNotice: { enabled: true, texts: {} } },
        });
        expect(enabled.status()).toBe(200);
        for (const largeText of [false, true]) {
          if (largeText) await enlargedText(page);
          for (const width of [320, 390, 1440]) {
            await page.context().clearCookies({ name: 'bx_consent' });
            await page.setViewportSize({ width, height: 900 });
            const result = await measureLayoutShift(page, '/en/legal-notice');
            await expect(
              page.getByRole('region', { name: 'Cookie notice', exact: true }),
            ).toBeVisible();
            await testInfo.attach(`consent-layout-shifts-${width}-${largeText}`, {
              body: JSON.stringify({ width, largeText, ...result }),
              contentType: 'application/json',
            });
            expect(result.total, formatLayoutShift(result, 0)).toBe(0);
            await expectConsentLayout(page);
          }
        }
      } finally {
        const restored = await client.put(API + '/api/admin/settings/content', {
          headers,
          data: restore,
        });
        expect(restored.status()).toBe(200);
      }
    });

    for (const target of [
      '/de',
      '/de/impressum',
      'German managed page',
      'Managed offer with images',
      'Managed company with images',
      'Managed products with images',
      '/de/kontakt',
    ]) {
      // Keep the strict baseline and add only the image-bearing routes, home and contact to the delayed matrix.
      for (const delayed of target === '/de/impressum' || target === 'German managed page'
        ? [false]
        : [false, true]) {
        for (const width of [390, 1440]) {
          const threshold = target.includes('with images') || target === '/de/kontakt' ? 0.1 : 0.02;
          test(`${target} CLS stays below ${threshold} at ${width} px${delayed ? ' with delayed assets' : ''}`, async ({
            page,
          }, testInfo) => {
            const fixture = fixtures.find(fixture => fixture.label === target);
            const path =
              target === 'German managed page' ? paths.page?.de : (fixture?.path ?? target);
            if (!path) throw new Error('The German managed Page path is missing.');
            await page.emulateMedia({ colorScheme: 'light' });
            await page.setViewportSize({ width, height: 900 });
            if (delayed) await delayLayoutAssets(page);
            const result = await measureLayoutShift(page, path);
            await testInfo.attach('layout-shifts', {
              body: JSON.stringify({ path, width, delayed, ...result }),
              contentType: 'application/json',
            });
            if (target.includes('with images')) {
              await expect(page.locator('bx-blocks.body > section')).toHaveCount(3);
              await expect(page.locator('bx-page-head bx-blog-teaser img')).toHaveCount(1);
              expect(await page.locator('bx-blocks.body img').count()).toBeGreaterThan(0);
            }
            expect(
              result.total,
              `${path} at ${width} px\n${formatLayoutShift(result, threshold)}`,
            ).toBeLessThan(threshold);
          });
        }
      }
    }
  });

  for (const phones of [
    {
      label: '16- and 24-character phones',
      publicPhone: '+49 30 555014212',
      mobile: '+49 170 555 01 42 123456',
    },
    {
      label: 'long phones',
      publicPhone: '+49 30 555 01 42 12 34 56 78 90 12 34 56 78 90 12 34',
      mobile: '+49 170 555 01 42 12 34 56 78 90 12 34 56 78 90 12 34',
    },
  ]) {
    test.describe(`long-contact reflow with ${phones.label}`, () => {
      test.beforeAll(async ({ request }) => {
        test.setTimeout(120_000);
        await setOperator(request, {
          // Every group starts from the complete baseline in setOperator, then stresses all public field groups.
          legalName: 'ReflowOperator'.padEnd(120, 'x') + ' GmbH',
          owner: { name: 'ReflowContactPerson'.padEnd(120, 'x') },
          street: 'ReflowStreet'.padEnd(120, 'x'),
          houseNumber: '123456789',
          addressSuffix: 'ReflowAddressSuffix'.padEnd(120, 'x'),
          city: 'ReflowCity'.padEnd(120, 'x'),
          region: 'ReflowRegion'.padEnd(120, 'x'),
          registerCourt: 'ReflowRegisterCourt'.padEnd(120, 'x'),
          registerNumber: 'HRB'.padEnd(64, '1'),
          publicEmail: 'contact.address.for.the.reflow.check.'.padEnd(48, 'x') + '@example.org',
          // Include A4's 160-character URL rather than only a shorter address.
          website: 'https://example.org/'.padEnd(160, 'a'),
          developerEmail:
            'developer.address.for.the.reflow.check.'.padEnd(48, 'x') + '@example.org',
          // A distinct URL makes setOperator wait for this fixture in the SSR cache too.
          developerUrl: `https://agency.example.org/${phones.publicPhone.length}/`.padEnd(60, 'b'),
          publicPhone: phones.publicPhone,
          mobile: phones.mobile,
          whatsapp: '+49 171 555 01 42 12 34 56 78 90 12 34 56 78 90',
          fax: '+49 30 555 01 43 12 34 56 78 90 12 34 56 78 90',
        });
      });

      test.afterAll(async ({ request }) => {
        test.setTimeout(120_000);
        // Do not leave this group's long values for the following logo/CLS tests, even after a reflow failure.
        await setOperator(request, {});
      });

      if (phones.label === '16- and 24-character phones') {
        for (const locale of KNOWN_LOCALES) {
          for (const target of ['page', 'post', ...LEGAL_PAGES, 'contact', 'demo'] as const) {
            test(`${locale} ${target} reflows compound words and icon contacts at 320 px and 200% text`, async ({
              page,
            }) => {
              const targets =
                target === 'demo'
                  ? (demoPaths[locale] ?? [])
                  : [
                      target === 'page' || target === 'post'
                        ? paths[target]?.[locale]
                        : `/${locale}/${pageSegments(target, locale).join('/')}`,
                    ];
              // The synthetic Page and post always run; a fresh installation may have no imported demo set.
              test.skip(targets.length === 0, 'No published demo managed Pages are installed.');
              await enlargedText(page);
              for (const path of targets) {
                if (!path) throw new Error(`The ${locale} ${target} fixture path is missing.`);
                const response = await gotoHydrated(page, path);
                expect(response?.status(), path).toBe(200);
                await expect(page.locator('html')).toHaveAttribute('lang', locale);
                if (target === 'page' || target === 'post') {
                  await expect(page.locator('main bx-page-head .title')).toContainText(compound);
                  await expect(page.locator('main bx-page-head .lead')).toHaveText(compound);
                  await expect(page.locator('main bx-rich-text .body > h2')).toHaveText(compound);
                  await expect(page.locator('main bx-rich-text .body > h2')).toHaveCSS(
                    'overflow-wrap',
                    'anywhere',
                  );
                  await expect(page.locator('main [data-article-measure]')).toHaveCount(
                    target === 'post' ? 1 : 0,
                  );
                }
                const index = page.locator('bx-legal-layout bx-accordion-item summary');
                if ((await index.count()) > 0) await index.first().click();
                await contactIcons(page);
                const values = page.locator('bx-public-footer .contact-column .value');
                await expect(values.filter({ hasText: phones.publicPhone })).toHaveCount(1);
                await expect(values.filter({ hasText: phones.mobile })).toHaveCount(1);
                await expectReflow(page, `${path} with icon contacts at 200% text`);
                const textOverflow = await page
                  .locator('bx-contact-page h2, bx-public-footer h2, bx-public-footer .legal-link')
                  .evaluateAll(elements =>
                    elements
                      .filter(element => element.scrollWidth > element.clientWidth + 1)
                      .map(element => element.textContent?.trim()),
                  );
                expect(textOverflow, 'contact and footer text stays inside its own box').toEqual(
                  [],
                );

                if (target === 'page' || target === 'post') {
                  // Exercise both configured font alternatives without changing shared site settings.
                  for (const family of ['system-ui', 'Georgia']) {
                    await page.locator('html').evaluate((root, font) => {
                      root.style.setProperty('--bx-font-heading', font);
                      root.style.setProperty('--bx-font-body', font);
                    }, family);
                    await expectReflow(page, `${path} with ${family} at 200% text`);
                  }
                  await page.locator('html').evaluate(root => {
                    root.style.removeProperty('--bx-font-heading');
                    root.style.removeProperty('--bx-font-body');
                  });
                }

                if (target === 'page') {
                  // Exercise intrinsic sizing in flexible cells, where break-word alone cannot shrink a long word.
                  const richText = page.locator('main bx-rich-text').first();
                  await richText.evaluate(node => {
                    const cell = document.createElement('div');
                    node.before(cell);
                    cell.append(node);
                  });
                  for (const display of ['flex', 'grid']) {
                    await richText.evaluate((node, layout) => {
                      const container = node.parentElement?.parentElement;
                      if (!container) throw new Error('The rich text container is missing.');
                      container.style.display = layout;
                      container.style.gridTemplateColumns = '1fr';
                    }, display);
                    await expectReflow(page, `${path} with rich text in a ${display} cell`);
                  }
                }
              }
            });
          }
        }
      }

      for (const path of [
        '/de/impressum',
        '/en/legal-notice',
        ...KNOWN_LOCALES.map(locale => `/${locale}`),
      ]) {
        for (const width of [320, 1440]) {
          test(`${path} reflows long contact values at ${width} px and 200% text`, async ({
            page,
          }) => {
            await enlargedText(page, width);
            await gotoHydrated(page, path);
            if (path === '/de/impressum' || path === '/en/legal-notice') {
              const mobileIndex = page.locator('bx-legal-layout .disclosure');
              const desktopIndex = page.locator('bx-legal-layout .aside');
              if (await mobileIndex.isVisible()) {
                await expect(desktopIndex).toBeHidden();
                await mobileIndex.locator('summary').click();
                await expect(mobileIndex.locator('details')).toHaveAttribute('open', '');
                await expect(mobileIndex.locator('.entries')).toBeVisible();
              } else {
                await expect(mobileIndex).toBeHidden();
                await expect(desktopIndex).toBeVisible();
                await expect(desktopIndex.locator('.entries')).toBeVisible();
              }
            }
            await expectReflow(
              page,
              `${path} with long contact values at ${width} px and 200% text`,
            );
            const menu = page.locator('bx-public-header .menu-button button');
            // 1440 px is above the viewport breakpoint, but 200% root text leaves too little room for desktop tools.
            await expect(menu).toBeVisible();
            await expect(menu).toBeInViewport({ ratio: 1 });
            await menu.click();
            const overlay = page.locator('bx-navigation-overlay dialog');
            await expect(overlay).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(overlay).not.toBeVisible();
            await expect(menu).toBeFocused();

            // Exercise the image path of a build-out too; retain Angular's style scope from the existing artwork.
            await page.locator('bx-public-header .brand bx-logo').evaluate(async logo => {
              const artwork = logo.querySelector('img, svg');
              if (!artwork) throw new Error('The header logo artwork is missing.');
              const image = document.createElement('img');
              for (const attribute of artwork.getAttributeNames()) {
                if (attribute.startsWith('_ngcontent-')) image.setAttribute(attribute, '');
              }
              image.width = 2400;
              image.height = 300;
              image.alt = 'Wide build-out logo';
              image.src =
                'data:image/svg+xml,' +
                encodeURIComponent(
                  '<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="300" viewBox="0 0 2400 300"><rect width="2400" height="300"/></svg>',
                );
              await image.decode();
              logo.replaceChildren(image);
            });
            await expect(menu).toBeInViewport({ ratio: 1 });
            await expectReflow(page, `${path} with a wide image logo`);
          });
        }
      }
    });
  }
});
