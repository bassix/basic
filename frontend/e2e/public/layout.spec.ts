import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, type Page } from '@playwright/test';

import { LEGAL_SLUGS, pageSegments } from '../../libs/core/i18n/src/legal-slugs';
import { publicFrameFailures } from '../../libs/core/testing/layout-measure';
import { relayRequest } from '../../libs/core/testing/relay-request';
import { gotoHydrated } from '../helpers/browser';
import {
  expectExcusedLines,
  expectedFor,
  expectPublicFrame,
  measureLines,
  measurePublicPage,
  settled,
  VIEWPORT_HEIGHT,
  watchRequests,
} from '../helpers/layout';
import { requireModules } from '../helpers/modules';
import { ROOT } from '../helpers/native';
import { publicTranslation } from '../helpers/public-translations';
import { FIRST_LOCALE } from '../helpers/site-languages';
import { openAgainWhileUnavailable, test } from '../helpers/styleguide';

// Layout regression test of the public pages (#400) against the production build (playwright.config.ts, project
// `layout`): header, content and footer on one edge, no horizontal scrolling, the gutter and the content width of the
// tokens, running text within the reading measure in article bodies only (#1411); legal documents: decision #659 (2026-11-05)
// replaces #626's legal prose cap; expectPublicFrame exempts only bx-legal-page text from the line check.
// The page list is not typed in: it is found from the home page by
// its links (header and footer) and the private style guide index, plus literal route paths and a missing page.
const LANG = 'en';
const NOT_FOUND = `/${LANG}/not-a-page`;
const BACKEND = process.env['E2E_API_URL'] ?? 'http://127.0.0.1:10201';
// The localized legal pages: German compound words and longer French labels exercise the legal layout. The
// terms exist only while they are switched on (#510): the project `layout-terms` switches them on for the run, so the
// crawl finds them in the footer too.
const LOCALIZED = [
  '/de/impressum',
  '/de/datenschutz',
  '/de/agb',
  '/fr/mentions-legales',
  '/fr/confidentialite',
  '/fr/conditions-generales',
];
// Running text that exceeds the reading measure today and has an owner (the Product Owner agrees to each entry): the
// element, named by its tag and the start of its text, and the viewports where it happens. Only that text at only those
// viewports is excused; every other line, and everything else about the page, stays blocking. A separate test asserts
// the excused text and must fail, so that fixing it turns that test red until the entry is removed.
interface KnownFailure {
  readonly excuse: readonly string[];
  readonly widths: readonly number[];
  /** Why, and who follows up. */
  readonly reason: string;
}

// None today: the last entries were fixed by #445.
const KNOWN_FAILURES: Readonly<Record<string, KnownFailure>> = {};
const ROUTES = join(ROOT, 'frontend', 'libs', 'project', 'pages', 'routes.ts');

/** Literal `path: '...'` entries of the page routes (no parameters, no wildcards). */
function routedPaths(): string[] {
  const paths = [...readFileSync(ROUTES, 'utf8').matchAll(/^\s+path: '([^':*]*)',$/gm)].map(
    m => m[1] ?? '',
  );

  return paths.map(path => `/${LANG}${path === '' ? '' : `/${path}`}`);
}

// nginx proxies browser API calls in deployment; the bare SSR listener used here does not. Legal responses are
// no-cache and Angular fetches them again after hydration. Relay GETs to the real native API so the test measures
// the document instead of its 404 fallback, preserving the backend's cache headers and the existing POST mocks.
async function relayPublicApi(page: Page): Promise<void> {
  await page.route('**/api/**', route => relayRequest(route, BACKEND));
}

test.beforeEach(async ({ page }) => relayPublicApi(page));
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'wait' }));

test.describe('public layout', { tag: '@starter-demo' }, () => {
  let pages: string[] = [];
  test.beforeAll(async ({ browser, baseURL, guideState }) => {
    // a loaded shared runner renders a page in seconds: the crawl may take a while
    test.setTimeout(180_000);
    const context = await browser.newContext({
      viewport: { width: 1440, height: VIEWPORT_HEIGHT },
      baseURL,
      // The crawler must see the same private guide pages as the measurement's admin session.
      storageState: guideState,
    });
    const page = await context.newPage();
    openAgainWhileUnavailable(page);
    // The crawl reads links from the server-rendered HTML only, so it needs no API relay; relaying its hydration
    // requests made the crawl wait on requests that every navigation cancels (#649).
    const found = new Set<string>([...routedPaths(), ...LOCALIZED, NOT_FOUND]);
    const seen = new Set<string>();
    // The private guide has no public links; seed its index explicitly and crawl with the admin storage state.
    const queue = [`/${LANG}`, `/${LANG}/styleguide`];

    // follow the internal links of the language, never more than 60 pages; a link that redirects (the sign-in entry
    // leads to the admin, which has its own spec) is not a page of the site
    while (queue.length > 0 && seen.size < 60) {
      const path = queue.pop() ?? '';

      seen.add(path);

      const response = await page.goto(path);

      if (response?.request().redirectedFrom() !== null) {
        found.delete(path);
        continue;
      }
      found.add(path);

      const links = await page.locator(`a[href^="/${LANG}"]`).evaluateAll(anchors =>
        anchors
          // The invented customer session demonstrates routes even when the customers module is off.
          .filter(anchor => anchor.closest('bx-styleguide-account-entry') === null)
          .map(a => new URL((a as HTMLAnchorElement).href).pathname.replace(/\/$/, '')),
      );

      queue.push(...links.filter(link => !seen.has(link) && !queue.includes(link)));
    }
    await context.close();
    pages = [...found].sort();
  });

  for (const width of [390, 1440]) {
    test(`${width}px`, async ({ page }) => {
      test.setTimeout(240_000);
      watchRequests(page);
      expect(pages.length, 'pages found').toBeGreaterThan(4);
      expect(pages, 'the terms are measured').toEqual(
        expect.arrayContaining(['/en/terms', '/de/agb']),
      );
      expect(pages, 'the private guide and its children are measured').toEqual(
        expect.arrayContaining(['/en/styleguide', '/en/styleguide/basics']),
      );
      test.info().annotations.push({ type: 'pages', description: pages.join(' ') });
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      for (const path of pages) {
        if (path === NOT_FOUND) {
          // Check the real SSR status outside the browser console, then measure the same fallback via the router.
          // A document navigation to the intentional 404 would itself log a failed resource in Chromium.
          const response = await page.request.get(path);

          expect(response.status(), path).toBe(404);
          await gotoHydrated(page, `/${LANG}`);
          const missing = page.waitForResponse(
            reply => new URL(reply.url()).pathname === `/api/pages/${LANG}/not-a-page`,
          );
          await page.evaluate(target => {
            history.pushState(null, '', target);
            dispatchEvent(new PopStateEvent('popstate'));
          }, path);
          expect((await missing).status()).toBe(404);
          await expect(page.locator('bx-not-found-page')).toBeVisible();
          await expect(page.locator('bx-managed-page bx-not-found-page')).toBeVisible();
          await expect(page.locator('meta[name="description"]')).toHaveCount(1);
          await expect(page.locator('meta[name="description"]')).toHaveAttribute(
            'content',
            publicTranslation('en', 'error.notFound.description'),
          );
          await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
          await expect(page.locator('link[rel="canonical"], link[rel="alternate"]')).toHaveCount(0);
          const notFound = page.locator('bx-not-found-page');
          await expect(notFound.locator('bx-page-head')).toHaveAttribute('data-align', 'content');
          const head = await notFound.locator('h1').boundingBox();
          const actions = await notFound.locator('.actions').boundingBox();
          expect(head).not.toBeNull();
          expect(actions).not.toBeNull();
          expect(Math.abs((head?.x ?? 0) - (actions?.x ?? 0))).toBeLessThanOrEqual(1);
        } else {
          const response = await page.goto(path);

          expect(response?.status(), path).toBe(200);
          if (path.startsWith(`/${LANG}/styleguide`)) {
            await expect(page.locator('bx-styleguide-layout')).toBeVisible();
          }
        }
        await settled(page);
        const known = KNOWN_FAILURES[path];

        await expectPublicFrame(page, path, {
          excuse: known?.widths.includes(width) === true ? known.excuse : [],
        });
      }
    });
  }

  test('wildcard failures retain the translated 404 description', async ({ page }) => {
    // The punctuation makes the managed-page matcher decline this path, reaching the wildcard route.
    const path = `/${LANG}/not-a-page!`;
    const response = await page.request.get(path);

    expect(response.status()).toBe(404);
    await gotoHydrated(page, `/${LANG}`);
    await page.evaluate(target => {
      history.pushState(null, '', target);
      dispatchEvent(new PopStateEvent('popstate'));
    }, path);
    await expect(page.locator('bx-not-found-page')).toBeVisible();
    await expect(page.locator('bx-managed-page')).toHaveCount(0);
    await expect(page.locator('meta[name="description"]')).toHaveCount(1);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      publicTranslation('en', 'error.notFound.description'),
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
    await expect(page.locator('link[rel="canonical"], link[rel="alternate"]')).toHaveCount(0);
  });

  for (const [path, { excuse, widths }] of Object.entries(KNOWN_FAILURES)) {
    for (const width of widths) {
      test(`known failure ${path} at ${width}px: the excused text is still too wide`, async ({
        page,
      }) => {
        watchRequests(page);
        await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
        await page.goto(path);
        await settled(page);
        await expectExcusedLines(page, path, excuse);
      });
    }
  }

  // #423: the thanks page after a send stands in the frame of the contact page: the same page box, the record where the
  // form was. The form's two requests are answered here, so no request is stored and no limit is spent.
  for (const width of [390, 1440] as const) {
    test(`the thanks page after a send shares the contact page's edges at ${width}px`, async ({
      page,
      request,
    }) => {
      await requireModules(request, test.info(), ['contact'], BACKEND);
      watchRequests(page);
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      await page.route('**/api/forms/token?*', route =>
        route.fulfill({
          json: {
            ts0: 1_793_780_000,
            ts: 1_793_780_000,
            nonce: 'a'.repeat(32),
            sig: 'b'.repeat(64),
          },
        }),
      );
      await page.route('**/api/contact', route =>
        route.fulfill({ status: 202, json: { status: 'accepted' } }),
      );
      await page.goto(`/${LANG}/contact`);
      await settled(page);
      const box = async (
        selector: string,
      ): Promise<{ left: number; right: number; top: number; bottom: number }> => {
        const rect = await page.locator(selector).boundingBox();

        return {
          left: rect?.x ?? -1,
          right: (rect?.x ?? -1) + (rect?.width ?? 0),
          top: rect?.y ?? -1,
          bottom: (rect?.y ?? -1) + (rect?.height ?? 0),
        };
      };
      const contact = await box('article.contact');
      const form = await box('article.contact section.write');
      const details = await box('article.contact section.details');
      const maximumFormWidth = await page
        .locator('article.contact section.write')
        .evaluate(element => Number.parseFloat(getComputedStyle(element).maxWidth));

      // the details follow the form in the same reading column at every width
      expect(details.top, 'the details follow the form').toBeGreaterThan(form.bottom);
      expect(Math.abs(details.left - form.left), 'one column').toBeLessThanOrEqual(1);

      const contactForm = page.locator('bx-contact-form form');
      await contactForm.getByLabel('Name').fill('Ada Lovelace');
      await contactForm.getByLabel('E-mail address').fill('ada@example.org');
      await contactForm.getByLabel('Message').fill('We would like to talk about a new website.');
      await expect(contactForm.locator('input[name="consent"]')).toHaveCount(0);
      await contactForm.getByRole('button', { name: 'Send message' }).click();
      await expect(page).toHaveURL(/\/en\/contact\/thanks$/, { timeout: 15_000 });
      await expect(page.getByRole('region', { name: 'Your request' })).toBeVisible();
      await settled(page);

      const thanks = await box('article.thanks');
      const content = await box('article.thanks .content');
      const summary = await box('article.thanks section.summary');

      expect(Math.abs(thanks.left - contact.left), 'left edge of the page').toBeLessThanOrEqual(1);
      expect(Math.abs(thanks.right - contact.right), 'right edge of the page').toBeLessThanOrEqual(
        1,
      );
      expect(
        Math.abs(summary.left - form.left),
        'the record starts where the form did',
      ).toBeLessThanOrEqual(1);
      expect(
        summary.right - summary.left,
        'the record is no wider than the form maximum',
      ).toBeLessThanOrEqual(maximumFormWidth + 1);
      expect(
        Math.abs(content.left - form.left),
        'the conclusion starts at the form edge',
      ).toBeLessThanOrEqual(1);
      expect(
        content.right - content.left,
        'the conclusion is no wider than the form maximum',
      ).toBeLessThanOrEqual(maximumFormWidth + 1);
      await expectPublicFrame(page, `/${LANG}/contact/thanks with a sent request`);
    });
  }

  test('the home page respects the maximum content width at 3840px', async ({ page }) => {
    await page.setViewportSize({ width: 3840, height: VIEWPORT_HEIGHT });
    await page.goto(`/${LANG}`);
    await settled(page);
    await expectPublicFrame(page, 'home at 4K');
  });

  test('measurement canary: fragmented lines and an injected footer margin', async ({ page }) => {
    const words = 'reading measure '.repeat(12);

    await page.setViewportSize({ width: 1440, height: VIEWPORT_HEIGHT });
    await page.setContent(
      `<main><p id="long" style="width:1200px;font:16px monospace">${words}<a href="#">link text</a> ${words}<em>stress</em> ${words}</p>` +
        `<p id="short" style="width:300px;font:16px monospace">short <a href="#">link</a> text</p></main>`,
    );

    const lines = await page.evaluate(measureLines, ['main', 68] as const);
    const [long, short] = lines;

    expect(lines.length, 'paragraphs measured').toBe(2);
    expect(long?.width, 'the long paragraph is wider than its measure').toBeGreaterThan(
      (long?.measure ?? 0) + 1,
    );
    expect(short?.width, 'the short one fits').toBeLessThan((short?.measure ?? 0) + 1);

    await page.goto(`/${LANG}`);
    await settled(page);
    await expectPublicFrame(page, 'canary before injection');
    // a style change through the CSSOM: the content security policy forbids an injected <style> element
    await page.evaluate(() => {
      const main = document.querySelector<HTMLElement>('bx-public-footer footer .main');

      if (main) main.style.marginInline = '24px';
    });
    const shifted = await page.evaluate(measurePublicPage);
    expect(publicFrameFailures(shifted, expectedFor(1440), 1440)).toContain(
      'footer div: right edge',
    );
  });
});

// The inner legal column and its prose must fill the shared frame, like the tables (#659, replacing #626's prose cap).
test.describe('legal content width', { tag: '@starter-demo' }, () => {
  for (const [width, scheme] of [
    [390, 'light'],
    [1440, 'dark'],
  ] as const) {
    test(`${width}px ${scheme}`, async ({ page, context, baseURL }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      await context.addCookies([
        { name: 'bx_scheme', value: scheme, url: baseURL ?? 'http://localhost:10245' },
      ]);
      for (const path of LOCALIZED) {
        const response = await page.goto(path);
        await settled(page);
        const [heading] = await page.locator('main h1, main h2').allTextContents();
        const state = `${path}: HTTP ${response?.status()}, URL ${page.url()}, heading ${heading}`;
        await expect(page.locator('main bx-legal-layout'), state).toBeVisible();
        const notice = page.locator('main bx-legal-layout .notice-text');
        if ((await notice.count()) > 0) {
          await expect(notice, 'the notice text has no reading-measure cap (#659)').toHaveCSS(
            'max-width',
            'none',
          );
        }
        await expectPublicFrame(page, `${path} ${scheme}`);
      }
    });
  }

  for (const width of [1440]) {
    test(`without a section index at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: VIEWPORT_HEIGHT });
      await page.goto('/en');
      await settled(page);
      await page.route('**/api/legal/en/privacy', route =>
        route.fulfill({
          json: {
            slug: 'privacy',
            locale: 'en',
            title: 'Legal page without sections',
            bodyHtml:
              '<p>A legal document without second-level headings.</p>' +
              '<ul><li>A bullet</li></ul><ol><li>A numbered item</li></ol>' +
              '<dl><dt>Term</dt><dd>Definition</dd></dl><blockquote>A quotation</blockquote>' +
              '<table><tbody><tr><td>Label</td><td>Value</td></tr></tbody></table>',
            updatedAt: '2026-11-05T00:00:00Z',
          },
        }),
      );
      await page.locator('bx-public-footer .legal-column a[href="/en/privacy"]').click();
      await settled(page);
      await expect(page.locator('main article.legal')).toBeVisible();
      await expect(page.locator('main article.legal')).not.toHaveClass(/with-index/);
      await expectPublicFrame(page, 'legal page without a section index');
    });
  }
});

test('compact phone height restores at sm and preview headers leave real anchor offsets intact', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await gotoHydrated(page, '/en/styleguide/templates');
  // the real shell of the page: the style guide examples hold further headers
  const shell = page.locator('bx-public-layout > * > bx-public-header').first();
  await shell.evaluate(element => element.setAttribute('data-phone-height', 'compact'));
  const dimensions = await page.evaluate(() => {
    const styles = getComputedStyle(document.documentElement);
    const unit = Number.parseFloat(styles.fontSize);
    return {
      sm: Number.parseFloat(styles.getPropertyValue('--bx-breakpoint-sm')) * unit,
      compact:
        Number.parseFloat(styles.getPropertyValue('--bx-layout-header-height-phone-compact')) *
        unit,
      regular:
        Number.parseFloat(styles.getPropertyValue('--bx-layout-header-height-default')) * unit,
    };
  });
  for (const width of [390, dimensions.sm - 1, dimensions.sm, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(shell.locator(':scope > header')).toHaveCSS(
      'height',
      `${width < dimensions.sm ? dimensions.compact : dimensions.regular}px`,
    );
    const section = page.locator('#site-footer-options');
    await section.evaluate(element =>
      element.scrollIntoView({ block: 'start', behavior: 'instant' }),
    );
    const header = await shell.locator(':scope > header').boundingBox();
    const anchor = await section.boundingBox();
    expect(anchor?.y ?? -1).toBeGreaterThanOrEqual((header?.y ?? 0) + (header?.height ?? 0) - 1);
  }
  await page.setViewportSize({ width: 390, height: 900 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
    'the page does not scroll sideways at 390 px',
  ).toBeLessThanOrEqual(1);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await expect(shell.locator(':scope > header')).toHaveCSS('height', `${dimensions.compact * 2}px`);
});

for (const [width, size] of [
  [320, 100],
  [390, 100],
  [768, 100],
  [1100, 100],
  [1440, 100],
  [390, 200],
] as const) {
  test(`footer contacts share aligned columns at ${width}px and ${size}% text`, {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(percent => {
      const sheet = new CSSStyleSheet();
      // Give the example the same space as a site footer outside the guide.
      sheet.replaceSync(`html{font-size:${percent}% !important} #site-footer .frame{width:100vw}`);
      document.adoptedStyleSheets = [sheet];
    }, size);
    await gotoHydrated(page, '/de/styleguide/templates#site-footer');
    const column = page.locator('#site-footer .contact-column');
    await expect(column.locator('.chat')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    const geometry = (target = column) =>
      target.evaluate(cell => {
        const rows = Array.from(cell.querySelectorAll('.detail'), row => {
          const label = row.querySelector('dt')?.getBoundingClientRect();
          const value = row.querySelector('dd')?.getBoundingClientRect();
          if (!label || !value) throw new Error('Missing footer contact');
          const chat = row.querySelector('.chat');
          // Only the outside of the target may shrink at the fit boundary.
          const spare = chat ? chat.getBoundingClientRect().width - 24 : 0;
          return {
            inline: Math.abs(label.top - value.top) < 2 && label.right <= value.left,
            stacked: label.bottom <= value.top,
            labelEnd: label.right,
            labelWidth: label.width,
            valueStart: value.left,
            valueWidth: value.width - spare,
            flushLeft: Math.abs(label.left - value.left) <= 1,
          };
        });
        const chat = cell.querySelector('.chat');
        const number = chat?.previousElementSibling?.getBoundingClientRect();
        const icon = chat?.querySelector('svg')?.getBoundingClientRect();
        if (!chat || !number || !icon) throw new Error('Missing chat number or sign');
        const hit = chat.getBoundingClientRect();
        return {
          rows,
          inside: cell.scrollWidth <= cell.clientWidth,
          beside: number.right <= hit.left && number.top < hit.bottom && hit.top < number.bottom,
          gap: icon.left - number.right,
          offset: (icon.top + icon.bottom - number.top - number.bottom) / 2,
          width: hit.width,
          height: hit.height,
        };
      });
    const starter = page.locator('bx-public-layout > * > bx-public-footer .contact-column').first();
    await expect(starter.locator('.chat')).toBeVisible();
    const checkChat = (layout: Awaited<ReturnType<typeof geometry>>) => {
      expect(layout.inside && layout.beside).toBe(true);
      expect(Math.abs(layout.gap - (8 * size) / 100)).toBeLessThanOrEqual(1);
      expect(Math.abs(layout.offset)).toBeLessThanOrEqual(1);
      expect(layout.width).toBeGreaterThanOrEqual(24);
      expect(layout.height).toBeGreaterThanOrEqual(40);
    };
    const aligned = (layout: Awaited<ReturnType<typeof geometry>>) => {
      expect(layout.rows.length).toBeGreaterThan(1);
      checkChat(layout);
      for (const row of layout.rows) expect(row.inline).toBe(true);
      for (const edge of ['labelEnd', 'valueStart'] as const) {
        const positions = layout.rows.map(row => row[edge]);
        expect(Math.max(...positions) - Math.min(...positions), edge).toBeLessThanOrEqual(1);
      }
    };
    const initial = await geometry();
    expect(initial.rows.length).toBeGreaterThan(1);
    if (size === 200) {
      checkChat(initial);
      expect(initial.rows.every(row => row.stacked && row.flushLeft)).toBe(true);
    } else {
      aligned(await geometry(starter));
      aligned(initial);
      // The widest label and the widest value (including the chat target) can be on different rows.
      const gap = await column
        .locator('.details')
        .evaluate(list => Number.parseFloat(getComputedStyle(list).columnGap));
      const fit =
        Math.max(...initial.rows.map(row => row.labelWidth)) +
        gap +
        Math.max(...initial.rows.map(row => row.valueWidth));
      await column.evaluate((cell, pixels) => {
        cell.style.width = `${pixels}px`;
      }, fit);
      aligned(await geometry());
      await column.evaluate((cell, pixels) => {
        cell.style.width = `${pixels}px`;
      }, fit - 1);
      const narrow = await geometry();
      expect(narrow.rows.every(row => row.stacked && row.flushLeft)).toBe(true);
      checkChat(narrow);
    }
  });
}

for (const scheme of ['light', 'dark'] as const) {
  for (const textSize of ['100%', '200%']) {
    test(`muted two-row header and footer reflow at ${textSize} text in ${scheme}`, {
      tag: '@starter-demo',
    }, async ({ page }) => {
      await page.context().clearCookies({ name: 'bx_scheme' });
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.addInitScript(size => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(`html{font-size:${size} !important}`);
        document.adoptedStyleSheets = [sheet];
      }, textSize);
      await gotoHydrated(page, '/en/styleguide/templates');
      await expect(page.locator('html')).toHaveAttribute('data-scheme', scheme);
      const frame = page.getByTestId('compact-header-3');
      const header = frame.locator('bx-public-header');
      // Reuse the configured inert preview without publishing a second live header's global sticky offsets.
      // Only its CSS mode changes; the muted row and claim come from the component's real template/options.
      await header.evaluate(element => element.setAttribute('data-bar', 'responsive'));
      const outerHeader = header.locator(':scope > header');
      const navigation = outerHeader.locator(':scope > .band bx-navigation');
      const claim = outerHeader.locator('.claim');
      const menu = outerHeader.locator('.menu-button button');
      const large = textSize === '200%';

      // The same real template must reveal both rows together, including the row outside .frame.
      await frame.evaluate(element => (element.style.width = '1120px'));
      await expect(navigation).toHaveCount(1);
      await expect(claim).toHaveText('Home');
      await expect(navigation).toBeVisible({ visible: !large });
      await expect(claim).toBeVisible({ visible: !large });
      await expect(menu).toBeVisible({ visible: large });
      expect(await outerHeader.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(
        0,
      );
      if (!large) {
        const bar = await outerHeader.locator('.bar').boundingBox();
        const row = await navigation.boundingBox();
        expect(row?.y ?? -1).toBeGreaterThanOrEqual((bar?.y ?? 0) + (bar?.height ?? 0));
      }

      // Keep the viewport wide: a build-out's constrained wrapper must still collapse the bar.
      await frame.evaluate(element => (element.style.width = 'min(640px, 100%)'));
      const constrained = await outerHeader.boundingBox();
      expect(constrained?.width ?? 0).toBeGreaterThan(0);
      expect(constrained?.width ?? Infinity).toBeLessThanOrEqual(640);
      await expect(navigation).toBeHidden();
      await expect(claim).toBeHidden();
      await expect(menu).toBeVisible();
      await menu.focus();
      await expect(menu).toBeInViewport({ ratio: 1 });
      expect(await outerHeader.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(
        0,
      );
      await page.keyboard.press('Enter');
      const dialog = header.locator('bx-navigation-overlay dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('navigation', { name: 'Main', exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(menu).toBeFocused();
      await frame.evaluate(element => (element.style.width = '1120px'));
      await expect(navigation).toBeVisible({ visible: !large });
      await expect(claim).toBeVisible({ visible: !large });
      await expect(menu).toBeVisible({ visible: large });
      await frame.evaluate(element => element.style.removeProperty('width'));

      const footer = page.locator('bx-public-layout > * > bx-public-footer').first();
      const block = footer.locator('bx-operator-block');
      const legal = block.locator('.legal-column');
      await expect(legal).toHaveCSS('grid-column-start', large ? 'span 1' : 'span 5');
      if (large) {
        const placement = await block.evaluate(element => {
          const columns = [
            ...element.querySelectorAll(
              ':scope > .operator-column, :scope > .contact-column, :scope > .legal-column',
            ),
          ].map(column => column.getBoundingClientRect());
          const box = element.getBoundingClientRect();
          return {
            tracks: getComputedStyle(element).gridTemplateColumns.split(' ').length,
            count: columns.length,
            aligned: columns.every(
              column =>
                Math.abs(column.left - box.left) <= 1 && Math.abs(column.right - box.right) <= 1,
            ),
            stacked: columns.every(
              (column, index) => index === 0 || column.top >= (columns[index - 1]?.bottom ?? 0),
            ),
            overflow: element.scrollWidth - element.clientWidth,
          };
        });
        expect(placement).toEqual({
          tracks: 1,
          count: 3,
          aligned: true,
          stacked: true,
          overflow: 0,
        });
      }
      expect(await page.locator('html').evaluate(root => root.scrollWidth - root.clientWidth)).toBe(
        0,
      );
    });
  }
}

// Reflow (WCAG 1.4.4, 1.4.10): no page-level horizontal scroll at 320 and 390 px, at 100% and 200% text size, and the
// menu button of the header stays on the page; the compact phone header keeps a 48 px menu target. A data table of
// the text scrolls inside its own region. The text size applies before the first paint, as the font size setting of a
// browser does (#1537): a size set after the load hides a word that is too long for the line, because the page has
// not laid out with it. The German imprint carries the long words of the legal text (Verbraucherstreitbeilegung).
// The inherited pages are those of the first enabled language (issue 2156); the German imprint is the starter's own.
const contactPath = `/${FIRST_LOCALE}/${pageSegments('contact', FIRST_LOCALE).join('/')}`;
const REFLOW_PATHS = [
  `/${FIRST_LOCALE}`,
  contactPath,
  `/${FIRST_LOCALE}/${LEGAL_SLUGS['legal-notice'][FIRST_LOCALE]}`,
];
const STARTER_PATHS = ['/de/impressum'].filter(path => !REFLOW_PATHS.includes(path));
for (const path of [...REFLOW_PATHS, ...STARTER_PATHS]) {
  for (const [width, textSize] of [
    [320, '100%'],
    [390, '100%'],
    [320, '200%'],
    [390, '200%'],
  ] as const) {
    test(`${path} does not scroll sideways at ${width} px and ${textSize} text (#1423, #1537)`, {
      tag: STARTER_PATHS.includes(path) ? '@starter-demo' : [],
    }, async ({ page, request }) => {
      if (path === contactPath) {
        await requireModules(request, test.info(), ['contact'], BACKEND);
      }
      await page.setViewportSize({ width, height: 900 });
      // a constructed stylesheet exists before the document element does, so the size is there from the first layout
      await page.addInitScript(size => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(`html{font-size:${size} !important}`);
        document.adoptedStyleSheets = [sheet];
      }, textSize);
      await gotoHydrated(page, path);
      // the section index of a legal page is a closed disclosure on a phone: open it, a reader does
      const index = page.locator('bx-legal-layout bx-accordion-item summary');
      if ((await index.count()) > 0) await index.first().click();
      const measure = await page.evaluate(() => {
        // a word that is too long for its box overflows it; the box may sit inside a column that hides the overflow
        const clipped = [
          ...document.querySelectorAll('bx-legal-layout :is(h1, h2, h3, p, li, a, td, th)'),
        ]
          .filter(element => {
            const style = getComputedStyle(element);
            const scrolls = (box: Element | null): boolean =>
              box !== null &&
              (['auto', 'scroll'].includes(getComputedStyle(box).overflowX) ||
                scrolls(box.parentElement));

            return (
              style.display !== 'inline' &&
              element.scrollWidth > element.clientWidth + 1 &&
              !scrolls(element)
            );
          })
          .map(
            element =>
              `${element.tagName.toLowerCase()}.${element.className} ${element.textContent?.trim().slice(0, 40)}`,
          );

        return {
          scroll: document.documentElement.scrollWidth,
          inner: window.innerWidth,
          lang: document.documentElement.lang,
          clipped,
        };
      });
      expect(measure.scroll, `${path} scrollWidth against innerWidth`).toBeLessThanOrEqual(
        measure.inner,
      );
      expect(measure.clipped, 'text that is wider than its box').toEqual([]);
      expect(measure.lang).toBe(path.split('/')[1]);
      // Replacement headers own their controls; the overflow checks above apply to every shell.
      if (await page.locator('bx-public-shell > bx-public-header').count()) {
        await expect(page.getByRole('banner').locator('.menu-button button')).toBeInViewport();
      }
    });
  }
}

for (const [width, textSize] of [
  [320, '100%'],
  [390, '100%'],
  [320, '200%'],
  [390, '200%'],
] as const) {
  test(`compact phone header at ${width} px and ${textSize} text keeps a 48 px menu target and does not scroll sideways (#1423)`, {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await gotoHydrated(page, '/en');
    await page
      .locator('bx-public-layout > * > bx-public-header')
      .first()
      .evaluate(element => element.setAttribute('data-phone-height', 'compact'));
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(size => {
      document.documentElement.style.fontSize = size;
    }, textSize);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    const target = await page.locator('bx-public-header .menu-button button').boundingBox();

    expect(overflow).toBeLessThanOrEqual(1);
    expect(target?.width).toBeGreaterThanOrEqual(48);
    expect(target?.height).toBeGreaterThanOrEqual(48);
    await expect(page.locator('bx-public-header .menu-button button')).toBeInViewport();
  });
}
