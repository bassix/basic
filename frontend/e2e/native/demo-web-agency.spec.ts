import { expect, type Page } from '@playwright/test';

import { gotoHydrated, test } from '../helpers/browser';
import { createAdmin, navigate, signIn } from '../helpers/real-admin';

// The web-agency demo set (#941, #985) read as a visitor and as the editor. It runs against a stack that holds the set
// (`make demo ARGS="--set web-agency --native"`, media worker running) and is skipped otherwise, because the set replaces
// the starter home of the shared native database that the other journeys use. Every journey starts at the home page.
const LOADED = process.env['E2E_DEMO_SET'] === '1';
test.skip(
  !LOADED,
  'needs the web-agency demo set: run `make demo ARGS="--set web-agency --native"` and set E2E_DEMO_SET=1',
);

const LABELS = {
  en: {
    services: 'Services',
    design: 'Web design',
    news: 'News',
    blog: 'Blog',
    contact: 'Contact',
    about: 'About us',
    list: 'List view',
    grid: 'Grid view',
  },
  de: {
    services: 'Leistungen',
    design: 'Webdesign',
    news: 'News',
    blog: 'Blog',
    contact: 'Kontakt',
    about: 'Über uns',
    list: 'Listenansicht',
    grid: 'Rasteransicht',
  },
} as const;

function header(page: Page, name: string) {
  return page.locator('header').getByRole('link', { name, exact: true }).first();
}

function sidewaysOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

// The sample blocks stand in the developer corner (issue 3007): header, post, page.
async function openSampleBlocks(page: Page, locale: 'en' | 'de'): Promise<void> {
  await gotoHydrated(
    page,
    `/${locale}/${locale === 'en' ? 'developer-corner' : 'entwickler-ecke'}`,
  );
  await page
    .locator('.post-card h2 a')
    .filter({ hasText: locale === 'en' ? 'A block of your own' : 'Ein eigener Baustein' })
    .click();
  await page
    .locator('article')
    .getByRole('link', {
      name: locale === 'en' ? 'building blocks at work' : 'Bausteine im Einsatz',
      exact: true,
    })
    .click();
  await expect(page).toHaveURL(/\/(building-blocks-at-work|bausteine-im-einsatz)$/);
}

for (const locale of ['en', 'de'] as const) {
  test(`the developer corner leads to the sample blocks (${locale})`, async ({ page }) => {
    await openSampleBlocks(page, locale);
    await expect(page.locator('main bx-motion')).toHaveCount(2);
    await expect(page.locator('main bx-demo-block .category')).toHaveCount(6);
    // the style guide answers 404 without a sign-in, so the page names it and does not link it
    await expect(page.locator('main a[href*="/styleguide/"]')).toHaveCount(0);
  });
}

// The whole start page with its wide blocks, read to the end, so that lazy content counts too.
for (const locale of ['en', 'de'] as const) {
  test(`the start page never scrolls sideways at 390px (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await gotoHydrated(page, `/${locale}`);
    await expect(page.locator('main h1')).toBeVisible();
    await page.locator('footer').last().scrollIntoViewIfNeeded();
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(1);
  });
}

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`the ticker stays inside the page at 390px (${reducedMotion})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.emulateMedia({ reducedMotion });
    await openSampleBlocks(page, 'de');
    const ticker = page
      .locator('main bx-demo-block bx-motion')
      .filter({ has: page.locator('.ticker') });
    await ticker.scrollIntoViewIfNeeded();
    await expect(ticker.locator('[data-motion-content]')).toHaveCSS('overflow-x', 'clip');
    await expect(ticker.locator('[tabindex="0"]')).toHaveCount(0);
    if (reducedMotion === 'reduce') {
      await expect(ticker.locator('[data-motion-ticker]')).toHaveCount(0);
      await expect(ticker.locator('.ticker')).toHaveCSS('flex-wrap', 'wrap');
      await expect(ticker.locator('.ticker')).toHaveCSS('white-space', 'normal');
      expect(
        await ticker.locator('h2').evaluate(element => element.scrollWidth - element.clientWidth),
      ).toBeLessThanOrEqual(1);
    } else {
      await expect(ticker.locator('[data-motion-ticker]')).toHaveCount(1);
      await expect(ticker.locator('[aria-hidden="true"][inert]')).toHaveCount(1);
    }
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(1);
  });
}

test('the developer corner keeps its video blocked after necessary-only consent and reopens settings', async ({
  page,
}) => {
  const providerRequests: string[] = [];
  page.on('request', request => {
    if (/youtube|vimeo/.test(request.url())) providerRequests.push(request.url());
  });
  await gotoHydrated(page, '/en/building-blocks-at-work');
  const embed = page.locator('main bx-embed-block');
  await embed.scrollIntoViewIfNeeded();
  await expect(embed.locator('bx-external-media')).toBeVisible();
  await expect(embed.locator('iframe')).toHaveCount(0);
  await expect(embed.getByRole('link')).toHaveAttribute(
    'href',
    'https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ',
  );
  const notice = page.getByRole('region', { name: 'Cookie notice', exact: true });
  await notice.getByRole('button', { name: 'Necessary only', exact: true }).click();
  await expect(notice).toHaveCount(0);
  await gotoHydrated(page, '/en/building-blocks-at-work');
  await expect(notice).toHaveCount(0);
  await expect(embed.locator('bx-external-media')).toBeVisible();
  await expect(embed.locator('iframe')).toHaveCount(0);
  await page.getByRole('button', { name: 'Cookie settings', exact: true }).click();
  await expect(notice).toBeVisible();
  await expect(
    notice.getByRole('switch', { name: 'External media', exact: true }),
  ).not.toBeChecked();
  expect(providerRequests).toEqual([]);
});

for (const locale of ['en', 'de'] as const) {
  test(`start, services, a service page, News as grid and list and a post (${locale})`, async ({
    page,
  }) => {
    const text = LABELS[locale];
    await gotoHydrated(page, `/${locale}`);
    // the start page is the site home: a short H1, no date, the brand only above the H1 and in the title
    await expect(page.locator('main h1')).toHaveCount(1);
    expect((await page.locator('main h1').innerText()).includes('Lichtfeld')).toBe(false);
    await expect(page).toHaveTitle(/Lichtfeld/);
    await expect(page.locator('main img')).toHaveCount(13); // the head, three services, six customers, three posts
    await expect(page.locator('main time')).toHaveCount(0);
    // nothing that shows technique for its own sake; that stands in the developer corner (issue 3007)
    await expect(page.locator('main bx-motion')).toHaveCount(0);
    await expect(page.locator('main bx-demo-block .category')).toHaveCount(0);
    await expect(page.locator('main a[href*="/styleguide/"]')).toHaveCount(0);
    await expect(
      page.locator('footer').getByRole('button', {
        name: locale === 'en' ? 'Cookie settings' : 'Cookie-Einstellungen',
        exact: true,
      }),
    ).toBeVisible();
    // the header order: Services, About us, Blog, News, Contact; no Start item, and exactly one Blog entry (the demo's own)
    await expect(header(page, text.blog)).toBeVisible();
    await expect(
      page.locator('header').getByRole('link', { name: text.blog, exact: true }),
    ).toHaveCount(1);
    for (const start of ['Start', 'Welcome', 'Willkommen'])
      await expect(
        page.locator('header').getByRole('link', { name: start, exact: true }),
      ).toHaveCount(0);
    const xs: number[] = [];
    for (const name of [text.services, text.about, text.blog, text.news, text.contact]) {
      const box = await page
        .locator('header')
        .getByRole('link', { name, exact: true })
        .or(page.locator('header').getByRole('button', { name, exact: true }))
        .first()
        .boundingBox();
      expect(box, `${name} is in the header`).not.toBeNull();
      xs.push(box?.x ?? 0);
    }
    expect(xs, 'header order').toEqual([...xs].sort((a, b) => a - b));
    // the footer: the operator of the demo, no duplicate legal links
    const footer = page.getByRole('contentinfo');
    await expect(footer).toContainText('Lichtfeld Webagentur');
    await expect(footer).not.toContainText('Fictional demo');
    await expect(footer).not.toContainText('Alex Demo');
    await expect(footer.getByRole('link', { name: /^(Legal notice|Impressum)$/ })).toHaveCount(1);
    await expect(footer.getByRole('link', { name: /^(Privacy|Datenschutz)/ })).toHaveCount(1);

    await header(page, text.services).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/(services|leistungen)$`));
    await expect(page.locator('main h1')).toHaveCount(1);
    await expect(page.locator('main time')).toHaveCount(0);

    await page
      .locator('header')
      .getByRole('link', { name: text.services, exact: true })
      .first()
      .hover();
    await page
      .locator('header')
      .getByRole('link', { name: text.design, exact: true })
      .first()
      .click();
    await expect(page).toHaveURL(/web-?design$/);
    await expect(page.locator('main img')).toHaveCount(2); // the head and the picture beside the text
    await expect(page.locator('main time')).toHaveCount(0);

    await header(page, text.news).click();
    await expect(page.locator('.post-card')).toHaveCount(5); // the company updates
    await page
      .getByRole('button', { name: text.grid, exact: true })
      .click()
      .catch(() => undefined);
    await expect(page.locator('.post-grid')).not.toHaveClass(/post-list/);
    await page.getByRole('button', { name: text.list, exact: true }).click();
    await expect(page.locator('.post-grid')).toHaveClass(/post-list/);
    await expect(page.locator('.post-card time').first()).toBeVisible();
    await page.locator('.post-card h2 a').first().click();
    await expect(page.locator('article h1')).toHaveCount(1);
    await expect(page.locator('article time')).toHaveCount(1);
    await expect(page.locator('article img')).toHaveCount(1);
  });

  test(`the set replaces demo legal and privacy details (${locale})`, async ({ page }) => {
    await gotoHydrated(page, `/${locale}`);
    const footer = page.getByRole('contentinfo');
    await footer.getByRole('link', { name: /^(Legal notice|Impressum)$/ }).click();
    await expect(page.locator('main')).toContainText('Lichtfeld Webagentur GmbH');
    await expect(page.locator('main')).not.toContainText('DEMO-VAT');
    await expect(page.locator('main')).not.toContainText('DEMO-ECONOMIC-ID');
    await expect(page.locator('main')).not.toContainText('Fictional demo profession');
    await footer.getByRole('link', { name: /^(Privacy|Datenschutz)/ }).click();
    await expect(page.locator('main')).toContainText('Lichtfeld Hosting');
    await expect(page.locator('main')).not.toContainText('Demo Privacy Officer');
  });
}

for (const [locale, services, blog, servicesEyebrow, blogEyebrow] of [
  ['en', 'services', 'insights', 'Services', 'Ideas and insights'],
  ['de', 'leistungen', 'wissen', 'Leistungen', 'Ideen und Einblicke'],
  ['pl', 'uslugi', 'porady', 'Usługi', 'Pomysły i inspiracje'],
  ['fr', 'prestations', 'conseils', 'Prestations', 'Idées et perspectives'],
  ['es', 'servicios', 'consejos', 'Servicios', 'Ideas y perspectivas'],
  ['nl', 'diensten', 'kennis', 'Diensten', 'Ideeën en inzichten'],
  ['it', 'servizi', 'consigli', 'Servizi', 'Idee e approfondimenti'],
] as const) {
  test(`v4 demo page eyebrows are visible (${locale})`, async ({ page }) => {
    test.skip(
      process.env['E2E_CONTENT_MODEL'] !== 'v4',
      'page eyebrows belong to content model v4',
    );
    for (const [path, eyebrow] of [
      [services, servicesEyebrow],
      [blog, blogEyebrow],
    ] as const) {
      await gotoHydrated(page, `/${locale}/${path}`);
      await expect(page.locator('bx-page-head .eyebrow')).toHaveText(eyebrow);
    }
  });
}

for (const locale of ['en', 'de'] as const) {
  test(`home, Blog with only the expert articles, an article (${locale}); home, News, a post (${locale})`, async ({
    page,
  }) => {
    const text = LABELS[locale];
    await gotoHydrated(page, `/${locale}`);
    await header(page, text.blog).click();
    await expect(page.locator('main h1')).toHaveCount(1);
    await expect(page.locator('.post-card')).toHaveCount(8); // eight expert articles, no seeded "Demo Studio" post
    await expect(page.locator('.post-card h2 a').filter({ hasText: 'Demo Studio' })).toHaveCount(0);
    await page
      .getByRole('button', { name: text.grid, exact: true })
      .click()
      .catch(() => undefined);
    await page.getByRole('button', { name: text.list, exact: true }).click();
    await expect(page.locator('.post-grid')).toHaveClass(/post-list/);
    await page.locator('.post-card h2 a').first().click();
    await expect(page.locator('article h1')).toHaveCount(1);
    await expect(page.locator('article time')).toHaveCount(1);
    await expect(page.locator('article img')).toHaveCount(1);
    await expect(page.locator('article')).not.toContainText('{{media');

    await page.locator(`header a[href="/${locale}"]`).first().click(); // the logo leads home
    await expect(page).toHaveURL(new RegExp(`/${locale}$`));
    await header(page, text.news).click();
    await expect(page.locator('.post-card')).toHaveCount(5);
    await page.locator('.post-card h2 a').first().click();
    await expect(page.locator('article h1')).toHaveCount(1);
    await expect(page.locator('article img')).toHaveCount(1);
  });
}

test(`the summer party post shows its gallery`, async ({ page }) => {
  await gotoHydrated(page, '/de');
  await header(page, 'News').click();
  await page
    .locator('.post-card h2 a')
    .filter({ hasText: /Terrasse|Sommer/ })
    .first()
    .click();
  await expect(page.locator('article img')).toHaveCount(7); // the teaser and six gallery images
});

test('the media library shows the demo images in thematic folders', async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, createAdmin('demo-media'));
  await navigate(page, 'Media');
  const toggle = page.getByRole('button', { name: 'Browse folders', exact: true });
  if ((await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) !== 'true')
    await toggle.click();
  const tree = page.locator('bx-media-folders, bx-media-folder-tree').first();
  for (const folder of ['Team', 'Leistungen', 'News', 'Agentur'])
    await expect(tree.getByRole('button', { name: folder, exact: true })).toBeVisible();
  await tree.getByRole('button', { name: 'Leistungen', exact: true }).click();
  await expect(page.getByText('Folder: Leistungen', { exact: true })).toHaveCount(3);
  await tree.getByRole('button', { name: 'Expand Leistungen', exact: true }).click();
  await tree.getByRole('button', { name: 'Hosting', exact: true }).click();
  await expect(page.getByText('Folder: Leistungen / Hosting', { exact: true })).toHaveCount(1);
  // evidence still of the library with its folders (a folder of the demo set open, the nested one selected)
  const shots = process.env['DEMO_SHOTS_DIR'];
  if (shots) await page.screenshot({ path: `${shots}/media-library-folders.png`, fullPage: true });
});
