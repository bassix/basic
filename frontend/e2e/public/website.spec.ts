import { type APIRequestContext, expect, type Page, test as plain } from '@playwright/test';

import { type SitePublic } from '../../libs/core/contexts/website/api/site';
import { AXE_TEST_TIMEOUT_MS, expectNoAxeViolations, setScheme } from '../helpers/axe';
import { baselineOffsets } from '../helpers/baseline';
import { gotoHydrated, siteAppearanceItem, siteLanguageLink, test } from '../helpers/browser';
import { expectDeliveredPageStays } from '../helpers/delivered-page';
import { EMAIL, expectMasked, expectNoscriptNote, mainText } from '../helpers/masking';
import { requireModules } from '../helpers/modules';
import { publicTranslation } from '../helpers/public-translations';
import { ENABLED_LOCALES, FIRST_LOCALE } from '../helpers/site-languages';
import { drainGuideRoutes, test as guide } from '../helpers/styleguide';

const LOCALES = ['en', 'de', 'pl'] as const;

plain('every sitemap address serves the website directly', async ({ page, request }) => {
  plain.slow();
  const api = process.env['E2E_API_URL'] ?? 'http://127.0.0.1:10201';
  const response = await request.get(new URL('/sitemap.xml', api).href, { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  const { paths, alternates } = await page.evaluate(
    xml => {
      const sitemap = new DOMParser().parseFromString(xml, 'application/xml');
      const path = (address: string) => {
        const url = new URL(address);
        return url.pathname + url.search;
      };
      return {
        paths: Array.from(sitemap.querySelectorAll('loc'), loc => path(loc.textContent ?? '')),
        alternates: Array.from(sitemap.querySelectorAll('[hreflang]'), link =>
          path(link.getAttribute('href') ?? ''),
        ),
      };
    },
    await response.text(),
  );
  const siteResponse = await request.get(new URL('/api/site', api).href);
  expect(siteResponse.status()).toBe(200);
  const site = (await siteResponse.json()) as SitePublic;
  for (const locale of ENABLED_LOCALES) {
    // A designated v3 Page serves the root as an alias. Its own path stays canonical.
    const pagePath = site.contentModel === 'v4' ? undefined : site.home?.paths[locale];
    const home = pagePath ? `/${locale}/${pagePath}` : `/${locale}`;
    expect(
      paths.filter(path => path === home),
      home,
    ).toHaveLength(1);
  }
  expect(alternates.length).toBeGreaterThan(0);
  for (const path of new Set([...paths, ...alternates])) {
    expect(path).toMatch(/^\/[a-z]{2}(?:\/|$)/);
    const result = await request.get(path, { maxRedirects: 0 });
    expect(result.status(), path).toBe(200);
    await result.dispose();
  }
});

const MISSING_PAGE = `/${FIRST_LOCALE}/not-a-page`;

/**
 * One address of every kind of page this site has, whatever its content: listing, post, topic and so on. The start page
 * and a missing page are always there. Every address outside the page tree is in it (contact, legal pages, project).
 */
async function sampleAddresses(request: APIRequestContext): Promise<ReadonlyMap<string, string>> {
  const api = process.env['E2E_API_URL'] ?? 'http://127.0.0.1:10201';
  const sitemap = await request.get(new URL('/sitemap.xml', api).href);
  expect(sitemap.status()).toBe(200);
  const sample = new Map([
    ['start page', `/${FIRST_LOCALE}`],
    ['missing page', MISSING_PAGE],
  ]);
  for (const [, address = ''] of (await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)) {
    const path = new URL(address).pathname;
    if (!path.startsWith(`/${FIRST_LOCALE}/`)) continue;
    const response = await request.get(new URL('/api/pages' + path, api).href);
    if (!response.ok()) {
      expect(response.status(), path).toBe(404);
      sample.set(path, path);
      continue;
    }
    const answer = (await response.json()) as {
      type?: string;
      kind?: string;
      content?: { kind?: string } | null;
      tag?: unknown;
      pages?: number;
    };
    const kind = answer.tag
      ? 'topic'
      : (answer.type ?? answer.content?.kind ?? answer.kind ?? 'page');
    if (!sample.has(kind)) sample.set(kind, path);
    if ((answer.pages ?? 1) > 1) sample.set('second page', path + '?page=2');
  }
  return sample;
}

plain(
  'a delivered page keeps its place in search engines when browser requests fail',
  async ({ browser, request }) => {
    plain.setTimeout(180_000);
    const sample = await sampleAddresses(request);
    // Every address outside the page tree is visited, so the time follows their number (issue 3053).
    plain.setTimeout(180_000 + sample.size * 15_000);
    plain.info().annotations.push({ type: 'pages', description: [...sample.values()].join(' ') });
    for (const path of sample.values()) await expectDeliveredPageStays(browser, path);
  },
);

plain(
  'a page that is visited again inside the website is asked for again',
  async ({ page, request }) => {
    plain.slow();
    const sample = await sampleAddresses(request);
    const path = sample.get('listing') ?? sample.get('page') ?? MISSING_PAGE;
    const start = `/${FIRST_LOCALE}`;
    // The missing page never asks for another page itself, as the topic pages of the starter do for the blog, and has no
    // canonical link. The start page may show the sampled page.
    const elsewhere = path === MISSING_PAGE ? start : MISSING_PAGE;
    const asked: string[] = [];
    page.on('request', sent => {
      const { pathname } = new URL(sent.url());
      if (pathname === '/api/pages' + path) asked.push(pathname);
    });
    const open = (target: string): Promise<void> =>
      page.evaluate(address => {
        history.pushState(null, '', address);
        dispatchEvent(new PopStateEvent('popstate'));
      }, target);
    const canonical = (): Promise<string | null> =>
      page.evaluate(
        () => document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null,
      );

    await gotoHydrated(page, path);
    const delivered = await canonical();
    expect(asked, path).toEqual([]);
    await open(elsewhere);
    await expect.poll(canonical, elsewhere).not.toBe(delivered);
    await open(path);
    await expect.poll(canonical).toBe(delivered);
    expect(asked, path).toHaveLength(1);
  },
);

// The website journeys W1 to W4, W9 and W10 (issues #390 and #409). Each starts where a visitor starts: the root
// address or the home page. The contact journeys W5 to W7 are in contact.spec.ts, W8 accessibility is part of W4 below.
// the first-level heading of every legal page, from content/legal/<locale>/<slug>.md
const TITLES = {
  'legal-notice': {
    en: 'Legal notice',
    de: 'Impressum',
    pl: 'Informacje prawne',
    fr: 'Mentions légales',
    es: 'Aviso legal',
    nl: 'Wettelijke informatie',
    it: 'Note legali',
  },
  privacy: {
    en: 'Privacy policy',
    de: 'Datenschutzerklärung',
    pl: 'Polityka prywatności',
    fr: 'Politique de confidentialité',
    es: 'Política de privacidad',
    nl: 'Privacyverklaring',
    it: 'Informativa sulla privacy',
  },
} as const;
// the address of every legal page in each language (#409, libs/core/i18n/src/legal-slugs.ts)
const SLUGS = {
  'legal-notice': {
    en: 'legal-notice',
    de: 'impressum',
    pl: 'nota-prawna',
    fr: 'mentions-legales',
    es: 'aviso-legal',
    nl: 'juridische-informatie',
    it: 'note-legali',
  },
  privacy: {
    en: 'privacy',
    de: 'datenschutz',
    pl: 'polityka-prywatnosci',
    fr: 'confidentialite',
    es: 'privacidad',
    nl: 'privacyverklaring',
    it: 'informativa-privacy',
  },
} as const;
// the country of the seed (DE) in each language (#276), from the ICU names of the backend
const COUNTRIES = {
  en: 'Germany',
  de: 'Deutschland',
  pl: 'Niemcy',
  fr: 'Allemagne',
  es: 'Alemania',
  nl: 'Duitsland',
  it: 'Germania',
} as const;
// the template notice of the seed (site setting `legal.templateNotice` is on), from `legal.templateNotice` in core.json
const NOTICES = {
  en: 'Template, have it reviewed by a lawyer before going live.',
  de: 'Vorlage, vor der Veröffentlichung rechtlich prüfen lassen.',
  pl: 'Wzór, przed publikacją proszę zlecić jego sprawdzenie prawnikowi.',
  fr: 'Modèle, à faire vérifier par un juriste avant la mise en ligne.',
  es: 'Plantilla, hágala revisar por un abogado antes de publicarla.',
  nl: 'Sjabloon, laat het door een jurist controleren voordat het live gaat.',
  it: 'Modello: prima della pubblicazione, chieda a un legale di verificarlo.',
} as const;
// a run of at least seven digits (a date is not a phone number: `mainText` cuts the `time` element out)
const PHONE = /(?:\+|\b00)?\d(?:[\s().-]?\d){6,}/;
// the operator of the seed (backend OperatorSeeder): the legal name is public, the contact values are not
const OPERATOR = 'Demo Studio GmbH';

// W1: "/" leads by Accept-Language, the server delivers the content, the browser hydrates without errors (the shared
// fixture fails on every console error, NG0 hydration code and page exception).
for (const locale of LOCALES) {
  test.describe(`W1 home page in ${locale}`, { tag: '@starter-demo' }, () => {
    test.use({ locale });

    test(`/ leads a ${locale} browser to /${locale}, with the content in the server HTML and a clean hydration`, {
      tag: locale === 'en' ? ['@smoke'] : [],
    }, async ({ page, request, context }) => {
      const consoleErrors: string[] = [];
      const permissionRequests: string[] = [];
      page.on('console', message => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      page.on('request', request => {
        if (new URL(request.url()).pathname === '/api/me') permissionRequests.push(request.url());
      });
      const redirect = await request.get('/', {
        headers: { 'accept-language': locale },
        maxRedirects: 0,
      });

      expect(redirect.status()).toBe(302);
      expect(redirect.headers()['location']).toBe(`/${locale}`);

      // the HTTP document alone, as a visitor without JavaScript or a crawler gets it
      const html = await (await request.get(`/${locale}`)).text();

      expect(html).toContain('ng-server-context="ssr"');
      expect(html).toContain(`<html lang="${locale}"`);
      expect(html.match(/<h1\b/g)).toHaveLength(1);
      expect(html.match(/<bx-content-section\b/g)).toHaveLength(3);
      // the start page of the plain starter is its presentation (three sections, no tiles; #1998)
      expect(html).toContain('<bx-starter-start-page');
      expect(html.match(/<bx-tile[\s>]/g)).toBeNull();
      expect(html).toContain('<bx-operator-block');
      expect(html).not.toMatch(/<a\b[^>]*href="[^"]*\/styleguide(?:[/"#?])/);
      // the operator's contact values travel encoded: no address, no mailto, tel or WhatsApp link in the document
      expect(html).not.toMatch(/href="(?:mailto:|tel:|https:\/\/wa\.me)/);
      expect(html).not.toMatch(/canary-public|demo-studio\.invalid|555014[234]/);
      expect(EMAIL.exec(html)?.[0] ?? null).toBeNull();
      expectMasked(html);
      expectNoscriptNote(html, locale);

      let session: unknown;
      await page.route(
        '**/api/session',
        async route => {
          // Read the real upstream body before the browser can navigate and discard it.
          const upstream = await route.fetch({ maxRedirects: 0 });
          try {
            session = await upstream.json();
            await route.fulfill({ response: upstream });
          } finally {
            await upstream.dispose();
          }
        },
        { times: 1 },
      );
      await Promise.all([page.waitForResponse('**/api/session'), gotoHydrated(page, '/')]);
      expect(session).toEqual({ authenticated: false });
      await expect(page).toHaveURL(new RegExp(`/${locale}$`));
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(page.locator('bx-root')).toHaveAttribute('ng-server-context', 'ssr');
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await expect(page.getByRole('main')).toBeVisible();
      await expect(page.locator('a[href*="/styleguide"]')).toHaveCount(0);
      expect(consoleErrors).toEqual([]);
      expect(permissionRequests).toEqual([]);
      expect(await context.cookies()).toEqual([]);
    });
  });
}

// W12 (R-95-33): every public page answers with the nonce policy; the nonce is fresh per request, appears on every
// script and style of the document, and the browser blocks nothing (the shared fixture fails on any violation).
test('W12 content security policy: a fresh nonce per request on every script and style, no violation in the browser', async ({
  page,
  request,
}) => {
  const fetchPage = async (path: string): Promise<{ csp: string; nonce: string; html: string }> => {
    const response = await request.get(path);
    const csp = response.headers()['content-security-policy'] ?? '';

    return {
      csp,
      nonce: /'nonce-([^']+)'/.exec(csp)?.[1] ?? '',
      html: await response.text(),
    };
  };
  const first = await fetchPage(`/${FIRST_LOCALE}`);
  const second = await fetchPage(`/${FIRST_LOCALE}`);

  for (const { csp, nonce, html } of [first, second]) {
    expect(nonce.length, 'nonce of at least 128 bits').toBeGreaterThanOrEqual(22);
    // the dev server (native stack) leaves out strict-dynamic for its Vite client; ssr:smoke pins the production policy
    expect(csp).toMatch(
      new RegExp(`script-src 'self' 'nonce-${nonce.replace(/\W/g, '.')}'(?: 'strict-dynamic')?;`),
    );
    expect(csp).toContain(`style-src 'self' 'nonce-${nonce}'`);
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(/script-src[^;]*/.exec(csp)?.[0]).not.toContain('unsafe-inline');
    expect(html).not.toContain('__CSP_NONCE__');

    for (const tag of html.match(/<script\b[^>]*>|<style\b[^>]*>/g) ?? []) {
      // the transfer state is data, not code
      if (/type="application\/(?:json|ld\+json)"/.test(tag)) continue;
      // the Vite client of the dev server is a same-origin file without nonce
      if (tag.includes('src="/@vite/client"')) continue;
      expect(tag, 'script or style without the nonce').toContain(`nonce="${nonce}"`);
    }

    expect(html).not.toMatch(/<[^>]+\son[a-z]+\s*=/i);
  }

  expect(second.nonce).not.toBe(first.nonce);
  expect(first.html).toContain(`nonce="${first.nonce}"`);
  expect(first.html).not.toContain(second.nonce);

  const response = await request.get(`/${FIRST_LOCALE}`);

  expect(response.headers()['cache-control']).toContain('no-store');
  expect(response.headers()['vary']).toContain('Cookie');

  // the browser executes the page under the policy: hydrated, scheme script ran, nothing blocked
  await gotoHydrated(page, `/${FIRST_LOCALE}`);
  await expect(page.locator('html')).toHaveAttribute('data-scheme', /^(?:light|dark)$/);
});

// W2: the switcher changes URL and text; the choice beats the browser language after a reload.
test('Start page to a topic and on to Modules', { tag: '@starter-demo' }, async ({
  page,
  request,
}) => {
  await gotoHydrated(page, '/en');
  const link = page.getByRole('link', { name: 'Explore the website foundation' });
  await link.focus();
  await link.press('Enter');
  await expect(page.locator('h1')).toBeFocused();
  await expect(page.locator('h1')).toHaveText('The website foundation');
  // the picture of the page has a disclosure of its own
  const disclosure = page.locator('bx-starter-topic-page summary', { hasText: 'Explore topics' });
  if (await disclosure.isVisible()) await disclosure.click();
  await page
    .getByRole('navigation', { name: 'Explore topics' })
    .getByRole('link', { name: 'Modules' })
    .click();
  await expect(page).toHaveURL(/\/en\/about\/modules$/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    /\/en\/about\/modules$/,
  );
  await expect(page.locator('link[hreflang]')).toHaveCount(8);
  await expect(page.locator('link[hreflang="de"]')).toHaveAttribute('href', /\/de\/ueber\/module$/);
  await expect(page.locator('[data-module="website"]')).toContainText('On');
  await page.goBack();
  await expect(page.locator('h1')).toHaveText('The website foundation');
  expect((await request.get('/en/about/unknown')).status()).toBe(404);
});

test.describe('W2 language switch', { tag: '@starter-demo' }, () => {
  test.use({ locale: 'pl-PL' });

  test('the footer switcher changes URL and text, and the choice is remembered over the browser language', async ({
    page,
    context,
  }) => {
    await gotoHydrated(page, '/');
    await expect(page).toHaveURL(/\/pl$/);
    const polish = await page.getByRole('heading', { level: 1 }).innerText();

    await siteLanguageLink(page, 'de').click();
    await expect(page).toHaveURL(/\/de$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(siteLanguageLink(page, 'de')).toHaveAttribute('aria-current', 'true');
    expect(await page.getByRole('heading', { level: 1 }).innerText()).not.toBe(polish);
    await expect
      .poll(async () => (await context.cookies()).find(cookie => cookie.name === 'bx_lang')?.value)
      .toBe('de');

    // the browser still speaks Polish, the visitor chose German
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await page.goto('/');
    await expect(page).toHaveURL(/\/de$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');

    await siteLanguageLink(page, 'it').click();
    await expect(page).toHaveURL(/\/it$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'it');
    await expect(siteLanguageLink(page, 'it')).toHaveAttribute('aria-current', 'true');
    await expect
      .poll(async () => (await context.cookies()).find(cookie => cookie.name === 'bx_lang')?.value)
      .toBe('it');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'it');
    await page.goto('/');
    await expect(page).toHaveURL(/\/it$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'it');
  });
});

// W3: dark and light change the page, the server renders the choice after a reload.
test('W3 appearance: the scheme changes the page and survives a reload, already in the server response', {
  tag: '@starter-demo',
}, async ({ page }) => {
  const look = (): Promise<string> =>
    page.evaluate(
      () =>
        getComputedStyle(document.documentElement).getPropertyValue('--bx-primary').trim() +
        getComputedStyle(document.body).color,
    );

  await gotoHydrated(page, '/en');
  await setScheme(page, 'light');
  const light = await look();

  await setScheme(page, 'dark');
  expect(await look()).not.toBe(light);

  const reloaded = await page.reload();

  expect(/<html[^>]*>/.exec((await reloaded?.text()) ?? '')?.[0]).toContain('data-scheme="dark"');
  await expect(page.locator('html')).toHaveAttribute('data-scheme', 'dark');
  await expect(await siteAppearanceItem(page, 'Dark')).toHaveAttribute('aria-checked', 'true');

  await setScheme(page, 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-scheme', 'light');
  expect(await look()).toBe(light);
});

test('preference choices store protocol-appropriate cookies and system expires the scheme', {
  tag: '@starter-demo',
}, async ({ page, context }) => {
  await context.clearCookies();
  await gotoHydrated(page, '/en');
  const started = Date.now() / 1000;
  const secure = new URL(page.url()).protocol === 'https:';
  expect(
    (await context.cookies()).filter(cookie =>
      ['bx_scheme', 'bx_theme', 'bx_lang'].includes(cookie.name),
    ),
  ).toEqual([]);

  const dark = await siteAppearanceItem(page, 'Dark');
  await dark.click();
  // Wait for the chosen item to close the menu before asking the helper to reopen it.
  await expect(dark).toBeHidden();
  await (await siteAppearanceItem(page, 'Indigo')).click();
  await siteLanguageLink(page, 'de').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  for (const [name, value] of [
    ['bx_scheme', 'dark'],
    ['bx_theme', 'indigo'],
    ['bx_lang', 'de'],
  ]) {
    await expect
      .poll(async () => (await context.cookies()).find(cookie => cookie.name === name)?.value)
      .toBe(value);
    const cookie = (await context.cookies()).find(cookie => cookie.name === name);
    expect(cookie).toMatchObject({
      name,
      value,
      secure,
      httpOnly: false,
      sameSite: 'Lax',
      path: '/',
    });
    expect(cookie?.expires).toBeGreaterThanOrEqual(started + 31_536_000 - 1);
    expect(cookie?.expires).toBeLessThanOrEqual(Date.now() / 1000 + 31_536_000 + 1);
  }
  // Return to English using the real control, then exercise the matching expiry attributes.
  await siteLanguageLink(page, 'en').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await (await siteAppearanceItem(page, 'System')).click();
  await expect
    .poll(async () => (await context.cookies()).some(cookie => cookie.name === 'bx_scheme'))
    .toBe(false);
  expect((await context.cookies()).find(cookie => cookie.name === 'bx_theme')?.value).toBe(
    'indigo',
  );
  expect((await context.cookies()).find(cookie => cookie.name === 'bx_lang')?.value).toBe('en');
});

// W4: from the footer to both legal pages with the operator's data. The contact values are not in the HTTP document
// (canary: R-95-03); the browser shows them once the page has hydrated.
test('W4/W8 legal pages and accessibility: footer to the legal notice and the privacy policy, contact values only in the hydrated page', {
  tag: '@starter-demo',
}, async ({ page, request }) => {
  test.setTimeout(AXE_TEST_TIMEOUT_MS + 30_000);
  await gotoHydrated(page, '/en');
  await page.locator('footer a[href="/en/legal-notice"]').click();
  await expect(page).toHaveURL(/\/en\/legal-notice$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Legal notice' })).toBeVisible();
  await expect(page.locator('bx-rich-text')).toContainText(OPERATOR);

  // after hydration the operator's table links the e-mail, landline, mobile and WhatsApp
  await expect(page.locator('bx-rich-text bx-contact-link[ngh]')).toHaveCount(0);
  await expect(page.locator('bx-rich-text bx-public-contacts[ngh]')).toHaveCount(0);
  const rich = page.locator('bx-rich-text');

  await expect(rich.locator('td a[href^="mailto:"]')).toHaveText(EMAIL);
  await expect(rich.locator('td a[href="tel:+492214710142"]')).toHaveText('+49 221 4710142');
  await expect(rich.locator('td a[href="https://wa.me/491515550143"]')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const contactHeights = await rich
    .locator('table')
    .filter({ has: page.locator('bx-contact-link[data-kind="email"]') })
    .locator('tr')
    .filter({ has: page.locator('td a') })
    .evaluateAll(rows => rows.map(row => row.getBoundingClientRect().height));
  expect(contactHeights.length).toBeGreaterThan(1);
  for (const height of contactHeights) expect(height).toBe(contactHeights[0]);
  await expect(rich.locator('td a[href="tel:+491515550144"]')).toHaveText('+49 151 5550144');
  await expect(
    rich
      .locator('tr')
      .filter({ has: page.locator('a[href="tel:+491515550144"]') })
      .locator('td')
      .first(),
  ).toHaveText('Mobile');
  await expect(
    rich
      .locator('tr')
      .filter({ has: page.locator('a[href="https://wa.me/491515550143"]') })
      .locator('td')
      .first(),
  ).toHaveText('WhatsApp');
  // the masking is explained, but nothing asks for JavaScript while it runs (#275, design/ui-checklist.md item 9)
  await expect(rich).toContainText('delivered in masked form');
  await expect(rich).not.toContainText('Contact details require JavaScript', {
    useInnerText: true,
  });
  await expect(rich).not.toContainText('enable JavaScript');

  // the section index (the sticky column of the desktop width): an entry keeps the legal page in the URL (the app has
  // <base href="/">) and brings the heading into view
  const entry = page.locator('nav.aside a').nth(1);
  const target = (await entry.textContent())?.trim() ?? '';

  await entry.click();
  await expect(page).toHaveURL(/\/en\/legal-notice#section-2$/);
  await expect(
    page.locator('main').getByRole('heading', { level: 2, name: target }),
  ).toBeInViewport();

  await page.locator('footer a[href="/en/privacy"]').click();
  await expect(page).toHaveURL(/\/en\/privacy$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible();
  await expect(page.locator('bx-rich-text')).toContainText(OPERATOR);
  await expect(
    rich
      .locator('tr')
      .filter({ has: page.locator('a[href="https://wa.me/491515550143"]') })
      .locator('td')
      .first(),
  ).toHaveText('WhatsApp, if offered');

  // Every legal translation reaches crawlers with its storage inventory and no contact value (R-95-05a).
  for (const slug of ['legal-notice', 'privacy'] as const) {
    for (const locale of Object.keys(TITLES[slug]) as (keyof typeof TITLES.privacy)[]) {
      const path = `/${locale}/${SLUGS[slug][locale]}`;
      const response = await request.get(path, { maxRedirects: 0 });
      const html = await response.text();

      expect(response.status(), path).toBe(200);
      expect(html).toContain('ng-server-context="ssr"');
      expect(html).toContain(`<html lang="${locale}"`);
      expect(html).toMatch(new RegExp(`<h1[^>]*>${TITLES[slug][locale]}</h1>`));
      if (slug === 'privacy') {
        for (const key of [
          'bx_admin_hints:*',
          'bx_media_view:*',
          'bx_media_page_size:*',
          'bx_admin_list_page_size:*',
        ]) {
          expect(html).toContain(key);
        }
      }
      expect(html).toMatch(/<time [^>]*datetime="\d{4}-\d{2}-\d{2}T/);
      expect(html).toContain('<bx-contact-link');
      // no placeholder is left behind, and the contact links are empty until the browser decodes them
      expect(html).not.toContain('class="bx-contact"');
      expect(html).not.toMatch(/href="(?:mailto|tel):/);
      expect(EMAIL.exec(html)?.[0] ?? null).toBeNull();
      expect(html).not.toMatch(/canary|public\.invalid|demo-studio\.invalid|555014[234]/);
      expect(mainText(html)).not.toMatch(PHONE);
      expectMasked(html);
      if (slug === 'legal-notice' && locale === 'de') {
        const serverRows = await page.evaluate(source => {
          // A second response has its own nonce. Parse only the sanitized article, so its head styles
          // never enter a document governed by the currently displayed page's CSP.
          const article = /<bx-rich-text\b[^>]*>[\s\S]*?<\/bx-rich-text>/.exec(source)?.[0];
          if (!article) throw new Error('The server response has no legal article');
          const document = new DOMParser().parseFromString(article, 'text/html');
          return [...document.querySelectorAll('bx-rich-text tbody tr')].map(row =>
            row.querySelector('td')?.textContent?.trim(),
          );
        }, html);
        await gotoHydrated(page, path);
        const hydratedRows = await page
          .locator('bx-rich-text tbody tr')
          .evaluateAll(rows => rows.map(row => row.querySelector('td')?.textContent?.trim()));
        expect(hydratedRows).toEqual(serverRows);
      }
      // the legal form and the country are shown by name, never as `gmbh` or `DE` (#250, #276)
      expect(html).toMatch(new RegExp(`<td[^>]*>${COUNTRIES[locale]}</td>`));
      expect(html).not.toMatch(/<td[^>]*>(?:gmbh|DE)<\/td>/);
      if (slug === 'legal-notice') {
        expect(html).toMatch(/<td[^>]*>GmbH<\/td>/);
      }
      // the template notice is part of the server render, not only of the hydrated page
      expect(mainText(html)).toContain(NOTICES[locale]);
      // without JavaScript the text asks for it with the note of the footer, inside noscript only (#275)
      expectNoscriptNote(/<main[\s\S]*?<\/main>/.exec(html)?.[0] ?? '', locale);
    }
  }
  // W8: all three public page types in both schemes, retaining all six axe scans.
  for (const path of ['/en', '/en/contact', '/en/legal-notice']) {
    await gotoHydrated(page, path);
    for (const scheme of ['light', 'dark'] as const) {
      await setScheme(page, scheme);
      await expectNoAxeViolations(page, `${path} (${scheme})`);
    }
  }
});

// W10 (#409): the legal pages live at the address of their language. The old English addresses answer 301
// before Angular renders (no JavaScript needed), an unknown slug stays a 404, the head names the seven addresses, the
// language switch keeps the page, and the section index sticks below the header.
test('W10 localized legal pages: 301 from the old address, alternates, language switch and sticky index', {
  tag: '@starter-demo',
}, async ({ page, request }) => {
  for (const slug of ['legal-notice', 'privacy'] as const) {
    for (const locale of ['de', 'pl', 'fr', 'es', 'nl', 'it'] as const) {
      const old = await request.get(`/${locale}/${slug}?utm=a`, { maxRedirects: 0 });

      expect(old.status(), `/${locale}/${slug}`).toBe(301);
      expect(old.headers()['location']).toBe(`/${locale}/${SLUGS[slug][locale]}?utm=a`);
    }
  }
  expect((await request.get('/en/impressum', { maxRedirects: 0 })).headers()['location']).toBe(
    '/en/legal-notice',
  );
  const missing = await request.get('/de/impressum-alt');
  expect(missing.status()).toBe(404);
  const missingHtml = await missing.text();
  expect(
    await page.evaluate(html => {
      const document = new DOMParser().parseFromString(html, 'text/html');
      return [...document.querySelectorAll('meta[name="description"]')].map(tag =>
        tag.getAttribute('content'),
      );
    }, missingHtml),
  ).toEqual([publicTranslation('de', 'error.notFound.description')]);
  expect(missingHtml).toMatch(/<meta[^>]*name="robots"[^>]*content="noindex"/);
  expect(missingHtml).not.toMatch(/<link[^>]*rel="(?:canonical|alternate)"/);

  const html = await (await request.get('/de/datenschutz')).text();

  for (const locale of ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as const) {
    expect(html).toMatch(
      new RegExp(
        `<link rel="alternate" hreflang="${locale}" href="[^"]*/${locale}/${SLUGS.privacy[locale]}"`,
      ),
    );
  }
  // the index is part of the server render, with the ids on the headings, so it works without JavaScript
  expect(html).toContain('href="/de/datenschutz#section-2"');
  expect(html).toMatch(/<h2[^>]* id="section-2"/);

  // from the German footer to the legal notice, then the language switch keeps the page and the section
  await gotoHydrated(page, '/de');
  await page.locator('footer a[href="/de/impressum"]').click();
  await expect(page).toHaveURL(/\/de\/impressum$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Impressum' })).toBeVisible();
  await page.locator('nav.aside a').nth(2).click();
  await expect(page).toHaveURL(/\/de\/impressum#section-3$/);
  await expect(page.locator('nav.aside a[aria-current="location"]')).toHaveText(
    'Register-, Steuer- und Berufsangaben',
  );

  // the index sticks below the header, with a gap, after the page has scrolled inside the text (the head stands above
  // the article now, so the sticky range of the index ends with the text)
  const before = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 100);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);
  const header = await page.getByRole('banner').boundingBox();
  const index = await page.locator('nav.aside').boundingBox();

  expect(index?.y ?? 0).toBeGreaterThan((header?.y ?? 0) + (header?.height ?? 0));
  await expect(page.locator('nav.aside')).toBeInViewport();

  // Whoever jumps to the end has read the last section: long after it and too low to be scrolled to the header.
  await page.evaluate(() => scrollTo({ top: 0 }));
  await expect(page.locator('nav.aside a').first()).toHaveAttribute('aria-current', 'location');
  await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight }));
  await expect(page.locator('nav.aside a').last()).toHaveAttribute('aria-current', 'location');

  await siteLanguageLink(page, 'fr').click();
  await expect(page).toHaveURL(/\/fr\/mentions-legales#section-3$/);
  await expect(
    page.getByRole('heading', { level: 1, name: TITLES['legal-notice'].fr }),
  ).toBeVisible();
});

// W11 (#423): every page has its address in the language of the page; the old English address answers 301.
test('W11 localized contact page: /de/kontakt renders, /de/contact leads there, the switch keeps the page', {
  tag: '@starter-demo',
}, async ({ page, request }) => {
  const german = await request.get('/de/kontakt', { maxRedirects: 0 });

  expect(german.status()).toBe(200);
  const html = await german.text();

  expect(html).toMatch(/<h1[^>]*>Kontakt<\/h1>/);
  expect(html).toMatch(/<link rel="canonical" href="[^"]*\/de\/kontakt"/);
  for (const [locale, path] of [
    ['en', 'contact'],
    ['de', 'kontakt'],
    ['es', 'contacto'],
    ['it', 'contatti'],
  ] as const) {
    expect(html).toMatch(
      new RegExp(`<link rel="alternate" hreflang="${locale}" href="[^"]*/${locale}/${path}"`),
    );
  }

  for (const [from, to] of [
    ['/de/contact?utm=a', '/de/kontakt?utm=a'],
    ['/de/contact/thanks', '/de/kontakt/danke'],
    ['/it/contact', '/it/contatti'],
    ['/en/kontakt', '/en/contact'],
  ] as const) {
    const old = await request.get(from, { maxRedirects: 0 });

    expect(old.status(), from).toBe(301);
    expect(old.headers()['location']).toBe(to);
  }
  expect((await request.get('/en/contact', { maxRedirects: 0 })).status()).toBe(200);

  // from the German home page through the header to the contact page, then the language switch keeps the page
  await gotoHydrated(page, '/de');
  await page.getByRole('banner').getByRole('link', { name: 'Kontakt' }).click();
  await expect(page).toHaveURL(/\/de\/kontakt$/);
  const contacts = page.locator('bx-contact-page bx-public-contacts');
  await expect(contacts.locator('dt')).toContainText(['E-Mail:', 'Tel.:', 'Handy:', 'WhatsApp:']);
  await expect(
    contacts.getByRole('link', { name: 'Handy +49 151 5550144 anrufen', exact: true }),
  ).toHaveAttribute('href', 'tel:+491515550144');
  await expect(contacts.locator('a.chat')).toHaveAttribute('href', 'https://wa.me/491515550143');

  await expect(page.getByRole('heading', { level: 1, name: 'Kontakt' })).toBeVisible();
  await siteLanguageLink(page, 'it').click();
  await expect(page).toHaveURL(/\/it\/contatti$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Contatti' })).toBeVisible();
  await siteLanguageLink(page, 'en').click();
  await expect(page).toHaveURL(/\/en\/contact$/);

  // an old address reached inside the app is corrected by the router as well
  await page.evaluate(() => {
    history.pushState(null, '', '/de/contact');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page).toHaveURL(/\/de\/kontakt$/);
});

// The native stack serves the admin on a separate port. A13 checks the rendered sign-in there.
plain(
  'W9 staff entry: the sign-in link of the header leads from the home page to the admin sign-in',
  { tag: '@starter-demo' },
  async ({ page }, testInfo) => {
    const api = process.env['E2E_API_URL'] ?? 'http://127.0.0.1:10201';
    const customers = (await requireModules(page.request, testInfo, [], api)).includes('customers');
    const staff = '/admin/login?lang=en';
    const entry = customers ? '/en/account/sign-in' : staff;
    await gotoHydrated(page, '/en');
    const redirect = await page.request.get('/en/login', { maxRedirects: 0 });
    expect(redirect.status()).toBe(302);
    expect(redirect.headers()['location']).toBe(entry);

    const link = page.getByRole('banner').getByRole('link', { name: 'Sign in' });
    await expect(link).toHaveAttribute('href', entry);
    if (customers) {
      await link.click();
      await expect(page).toHaveURL(entry);
    }
    const staffLink = customers
      ? page.locator('bx-customer-sign-in a[href="/admin/login?lang=en"]')
      : link;
    await expect(staffLink).toBeVisible();
    const destination = new URL(staff, page.url()).href;
    const navigation = page.waitForRequest(
      request => request.isNavigationRequest() && request.url() === destination,
    );
    await staffLink.click();
    expect((await navigation).method()).toBe('GET');
  },
);

// #425: on a phone the menu button of the header is a full touch target with a visible focus ring, and the logo keeps
// the header at its height.
test('the header menu button is a 48 x 48 px touch target at 390 px with a focus ring', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoHydrated(page, '/en/privacy');

  const banner = page.getByRole('banner');
  const button = banner.getByRole('button', { name: 'Open menu' });
  const box = await button.boundingBox();

  expect(box?.width ?? 0).toBeGreaterThanOrEqual(48);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(48);

  const header = (await banner.boundingBox())?.height ?? 0;
  const logo = (await banner.locator('a.brand').boundingBox())?.height ?? 0;

  expect(logo).toBeGreaterThan(0);
  expect(logo).toBeLessThan(header);

  await button.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  expect(await button.evaluate(element => getComputedStyle(element).outlineStyle)).toBe('solid');
});

// The skip link of the site: the first Tab stop, visible with focus; Enter moves focus to the main area.
test('the skip link is the first Tab stop and moves focus to the main area', async ({ page }) => {
  await gotoHydrated(page, `/${FIRST_LOCALE}`);

  const link = page.locator('bx-public-layout > bx-skip-link a');

  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport({ ratio: 1 });
  await expect(link).toHaveCSS('opacity', '1');
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
});

// #294: after a failed submit on a phone the first invalid field has the focus below the sticky header, and the skip
// link, which has no focus, is shown nowhere: not in the viewport and transparent, so no capture shows it either.
test('a failed contact submit at 390 px focuses the first invalid field below the header; the skip link stays hidden', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoHydrated(page, '/en/contact');
  await page.getByRole('button', { name: 'Send message' }).click();

  const name = page.locator('bx-contact-form').getByLabel('Name');
  const skip = page.locator('bx-public-layout > bx-skip-link a');

  await expect(name).toBeFocused();
  await expect(name).toBeInViewport({ ratio: 1 });
  const header = (await page.getByRole('banner').boundingBox())?.height ?? 0;

  expect((await name.boundingBox())?.y ?? 0).toBeGreaterThanOrEqual(header);
  await expect(skip).not.toBeInViewport();
  await expect(skip).toHaveCSS('opacity', '0');
});

// Footer privacy, permission failures, fragment navigation and geometry stay in the website journeys.
const ACCOUNT = {
  id: 'footer-test',
  displayName: 'Footer Test',
  email: 'footer@example.invalid',
  locale: 'en',
  profiles: [],
};

plain(
  'visitor and account without admin access: footer stays out of SSR and DOM',
  { tag: '@starter-demo' },
  async ({ page, request }) => {
    for (const permissions of [null, ['me.read']] as const) {
      await page.unroute('**/api/session');
      await page.unroute('**/api/me');
      const response = await request.get('/en/contact');
      const html = await response.text();
      const footer = /<bx-public-footer[\s\S]*?<\/bx-public-footer>/.exec(html)?.[0];

      expect(footer).toBeDefined();
      expect(footer).not.toMatch(/href="[^"]*\/styleguide|mailto:|tel:|wa\.me/);
      expect(html).not.toContain('"permissions":');
      expect(html).not.toMatch(
        /"(?:contactRecipients|systemRecipients|moderationRecipients|fromAddress|bounceAddress|publicReplyAddress)"\s*:/,
      );

      await page.route('**/api/session', route =>
        route.fulfill({
          json:
            permissions === null
              ? { authenticated: false }
              : { authenticated: true, displayName: ACCOUNT.displayName },
        }),
      );
      await page.route('**/api/me', route =>
        route.fulfill({
          status: permissions === null ? 401 : 200,
          json: { ...ACCOUNT, permissions: permissions ?? [] },
        }),
      );
      await page.goto('/en/contact');
      await expect(page.locator('bx-public-layout > bx-skip-link a')).not.toHaveAttribute(
        'jsaction',
        /.*/,
      );
      await expect(page.locator('bx-public-footer a[href$="/styleguide"]')).toHaveCount(0);

      await page.unroute('**/api/me');
      await page.route('**/api/me', route => route.fulfill({ status: 503, json: {} }));
      await page.reload();
      await expect(page.locator('bx-public-layout > bx-skip-link a')).not.toHaveAttribute(
        'jsaction',
        /.*/,
      );
      await expect(page.locator('bx-public-footer a[href$="/styleguide"]')).toHaveCount(0);
    }
  },
);

plain(
  'admin access reveals the account-menu link after hydration and sign-out removes it',
  { tag: '@starter-demo' },
  async ({ page }) => {
    let finish: (() => void) | undefined;
    const permission = new Promise<void>(resolve => {
      finish = resolve;
    });

    await page.route('**/api/session', route =>
      route.fulfill({
        json: { authenticated: true, displayName: ACCOUNT.displayName },
      }),
    );
    await page.route('**/api/me', async route => {
      await permission;
      await route.fulfill({ json: { ...ACCOUNT, permissions: ['admin.access'] } });
    });
    await page.route('**/api/logout', route => route.fulfill({ status: 204 }));
    await page.goto('/en/contact');
    const entry = page.locator('bx-public-header .bar bx-account-entry');
    const link = entry.locator('a[href="/en/styleguide"]');

    await expect(link).toHaveCount(0);
    finish?.();
    await entry.locator('bx-menu-button > button').click();
    await expect(link).toBeVisible();
    await expect(page.locator('bx-public-footer a[href$="/styleguide"]')).toHaveCount(0);
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
    await expect(link).toHaveCount(0);
  },
);

async function expectFormTarget(page: Page): Promise<void> {
  await expect(page.locator('#contact-form bx-contact-form')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const target = document.querySelector('#contact-form')?.getBoundingClientRect();
        const header = document.querySelector('bx-public-header header')?.getBoundingClientRect();

        return Boolean(
          target && header && target.top >= header.bottom - 1 && target.top < innerHeight,
        );
      }),
    )
    .toBe(true);
}

for (const javaScriptEnabled of [true, false]) {
  plain(
    `contact form footer links, JavaScript ${javaScriptEnabled ? 'on' : 'off'}`,
    { tag: '@starter-demo' },
    async ({ browser }) => {
      for (const [locale, slug, label] of [
        ['de', 'kontakt', 'Kontaktformular'],
        ['en', 'contact', 'Contact form'],
      ] as const) {
        const context = await browser.newContext({ javaScriptEnabled });
        const page = await context.newPage();
        const link = page.locator('bx-public-footer .contact-column .form-link');

        try {
          for (const start of [`/${locale}`, `/${locale}/${slug}`]) {
            if (javaScriptEnabled) await gotoHydrated(page, start);
            else await page.goto(start);
            await expect(link).toHaveText(label);
            await expect(link).toHaveAttribute('href', `/${locale}/${slug}#contact-form`);
            await link.click();
            await expect(page).toHaveURL(new RegExp(`/${locale}/${slug}#contact-form$`));
            await expectFormTarget(page);
            // Repeating the same fragment from the footer must scroll to the form again.
            await link.click();
            await expectFormTarget(page);
          }
        } finally {
          await context.close();
        }
      }
    },
  );
}

for (const width of [390, 1024, 1440, 3840]) {
  for (const surface of ['footer', 'card'] as const) {
    plain(
      `${surface} contacts align and keep separate keyboard targets at ${width}px`,
      { tag: '@starter-demo' },
      async ({ page, context, baseURL }) => {
        await page.setViewportSize({ width, height: 1000 });
        for (const locale of ['de', 'fr']) {
          for (const scheme of ['light', 'dark']) {
            await context.addCookies([
              { name: 'bx_scheme', value: scheme, url: baseURL ?? 'http://localhost:10252' },
            ]);
            const path =
              surface === 'footer'
                ? `/${locale}`
                : `/${locale}/${locale === 'de' ? 'kontakt' : 'contact'}`;
            await gotoHydrated(page, path);
            const footer = page.locator(
              surface === 'footer' ? 'bx-public-footer' : 'bx-contact-page .details',
            );
            const chat = footer.locator('.chat').first();

            await expect(chat).toBeVisible();
            await page.evaluate(() => document.fonts.ready);
            const contactGap = await page.evaluate(() => {
              const root = getComputedStyle(document.documentElement);
              return (
                2 *
                Number.parseFloat(root.getPropertyValue('--bx-space-unit')) *
                Number.parseFloat(root.fontSize)
              );
            });
            const layout = await footer.locator('dl').evaluate(dl => {
              const rect = (
                node: Element,
              ): Pick<DOMRect, 'top' | 'left' | 'right' | 'bottom' | 'width' | 'height'> => {
                const { top, left, right, bottom, width, height } = node.getBoundingClientRect();
                return { top, left, right, bottom, width, height };
              };
              return [...dl.querySelectorAll('.detail')].map(row => {
                const label = row.querySelector('dt');
                const value = row.querySelector('dd');
                if (!label || !value) throw new Error('Missing contact label or value');
                const labelRect = rect(label);
                const valueRect = rect(value);
                const icon = row.querySelector('.chat');
                const iconRect = icon ? rect(icon) : null;
                return {
                  label: labelRect,
                  value: valueRect,
                  icon: iconRect,
                };
              });
            });
            const inline = surface === 'footer' || width >= 640;
            if (inline) {
              const offsets = await baselineOffsets(footer.locator('dl'));
              expect(offsets).toHaveLength(layout.length);
              for (const offset of offsets) expect(offset).toBeLessThanOrEqual(1);
              for (const row of layout) expect(row.value.left).toBe(layout[0]?.value.left);
              if (surface === 'card') {
                for (const row of layout) expect(row.value.height).toBe(layout[0]?.value.height);
              }
            }
            for (const row of layout) {
              if (inline) {
                expect(row.value.left - row.label.right).toBe(contactGap);
              } else {
                expect(row.label.left).toBe(row.value.left);
                expect(row.value.top).toBeGreaterThan(row.label.bottom);
              }
              if (row.icon) {
                expect(row.icon.width).toBeGreaterThanOrEqual(40);
                expect(row.icon.height).toBeGreaterThanOrEqual(40);
              }
            }
            expect(
              await page.evaluate(() => document.documentElement.scrollWidth),
            ).toBeLessThanOrEqual(width);
            expect(
              await chat.evaluate(node => {
                const target = node.getBoundingClientRect();
                return [
                  ...(node.closest('bx-public-footer, bx-contact-page')?.querySelectorAll('a') ??
                    []),
                ]
                  .filter(other => other !== node)
                  .some(other => {
                    const rect = other.getBoundingClientRect();
                    return (
                      target.left < rect.right &&
                      target.right > rect.left &&
                      target.top < rect.bottom &&
                      target.bottom > rect.top
                    );
                  });
              }),
            ).toBe(false);
            const number = chat.locator('..').locator('.value');
            await number.focus();
            await page.keyboard.press('Tab');
            await expect(chat).toBeFocused();
            expect(await chat.evaluate(node => getComputedStyle(node).outlineStyle)).toBe('solid');
            const box = await chat.boundingBox();
            if (!box) throw new Error('Missing WhatsApp hit area');
            expect(
              await page.evaluate(
                ({ x, y }) => document.elementFromPoint(x, y)?.closest('a')?.className,
                { x: box.x + 2, y: box.y + 2 },
              ),
            ).toBe('chat');
            await page.keyboard.press('Tab');
            await expect(chat).not.toBeFocused();
          }
        }
      },
    );
  }
}

// Tagged: the picker is opened in the style guide's demo (English labels, issue 2156).
plain.describe('authenticated media journey', { tag: '@starter-demo' }, () => {
  guide.afterEach(drainGuideRoutes);
  // Deterministic media wire fixtures exercise the production HTTP client and UI; session and permissions come from
  // the shared authenticated fixture. Backend content validation remains the backend packages' tests.
  guide('media picker: upload, wait for a ready variant, search and select', async ({ page }) => {
    const item = {
      id: '00000000-0000-4000-8000-000000000688',
      kind: 'image',
      width: 2400,
      height: 800,
      version: 1,
      key: null,
      status: 'processing',
      alt: {},
      title: { en: 'Picker test image' },
      filename: 'picker-test.png',
      folderId: null,
      variants: [],
    };
    let uploaded = false;
    let polls = 0;
    await page.route('**/api/admin/media**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'POST' && url.pathname === '/api/admin/media') {
        expect(request.headers()['x-requested-with']).toBe('XMLHttpRequest');
        expect(request.headers()['content-type']).toMatch(/^multipart\/form-data; boundary=/);
        expect(request.postDataBuffer()?.toString()).toContain(
          'name="file"; filename="picker-test.png"',
        );
        uploaded = true;
        await route.fulfill({
          status: 202,
          headers: { Location: `/api/admin/media/${item.id}` },
          json: item,
        });
      } else if (request.method() !== 'GET') {
        throw new Error(`Unexpected media request: ${request.method()} ${url.pathname}`);
      } else if (url.pathname === '/api/admin/media-folders') {
        expect(url.searchParams.get('parent')).toBe('root');
        expect(url.searchParams.get('scope')).toBe('folder');
        await route.fulfill({ json: { items: [], total: 0, page: 1, pages: 1 } });
      } else if (url.pathname === `/api/admin/media/${item.id}/usages`) {
        await route.fulfill({ json: { items: [], revision: 'picker-test-usages' } });
      } else if (url.pathname === `/api/admin/media/${item.id}`) {
        polls += 1;
        if (polls > 1)
          Object.assign(item, {
            status: 'ready',
            variants: [
              {
                name: 'preview',
                mime: 'image/webp',
                width: 2400,
                height: 800,
                bytes: 1000,
                url: '/assets/brand/banner/basic-banner-light-mode.webp',
              },
            ],
          });
        await route.fulfill({ json: item });
      } else if (url.pathname === '/api/admin/media') {
        expect(url.searchParams.get('folder')).toBe('root');
        expect(url.searchParams.get('scope')).toBe('all');
        expect(url.searchParams.get('kind')).toBe('image');
        const matches =
          uploaded &&
          item.title.en.toLowerCase().includes((url.searchParams.get('q') ?? '').toLowerCase());
        await route.fulfill({
          json: { items: matches ? [item] : [], total: matches ? 1 : 0, page: 1, pages: 1 },
        });
      } else {
        throw new Error(`Unexpected media request: ${request.method()} ${url.pathname}`);
      }
    });
    // The authenticated fixture passes SSR access; wait for hydration before exercising the picker.
    await gotoHydrated(page, '/en/styleguide/components');
    const demo = page.locator('bx-media-picker-demo');
    const opener = demo.getByRole('button', { name: 'Choose an image', exact: true });
    await expect(opener).toBeEnabled();
    await opener.click();
    const dialog = demo.locator('bx-media-picker > bx-dialog > dialog');
    await expect(dialog).toHaveJSProperty('open', true);
    await expect(dialog.locator('.context-heading')).toHaveText('All images');
    await expect(dialog.locator('.upload-context')).toContainText('Upload destination: Files');
    await dialog.locator('input[type="file"]').setInputFiles({
      name: 'picker-test.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY9sAAAAASUVORK5CYII=',
        'base64',
      ),
    });
    const image = dialog.locator(`li[data-media-id="${item.id}"]`);
    const choose = image.getByRole('button', { name: 'Use image', exact: true });
    await expect(choose).toBeDisabled();
    await expect(choose).toBeEnabled();
    expect(polls).toBeGreaterThan(1);
    const searchReply = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === '/api/admin/media' && url.searchParams.get('q') === 'Picker test';
    });
    await dialog.getByRole('searchbox', { name: 'Search images', exact: true }).fill('Picker test');
    expect((await searchReply).status()).toBe(200);
    await expect(dialog.locator('li[data-media-id]')).toHaveCount(1);
    await choose.click();
    await expect(dialog).toHaveJSProperty('open', false);
    await expect(demo.getByRole('status')).toContainText('Picker test image');
    await expect(opener).toBeFocused();
  });
});
