import { expect } from '@playwright/test';

import { gotoHydrated } from '../helpers/browser';
import { EMAIL, expectMasked, expectNoscriptNote } from '../helpers/masking';
import { STARTER_PRESENTATION } from '../helpers/site-values';

import { expectHomeContent, type HomeSite, homeTiles } from './home-content';
import { gateCase, test } from './test';

gateCase('G1', () => {
  test('G1 English home redirects, renders masked SSR content and hydrates cleanly', async ({
    page,
    request,
    baseURL,
  }) => {
    // The job owns production-server lifecycle. Listing/importing the config needs no running stack.
    expect(baseURL, 'Gate requires the production E2E_BASE_URL').toBeDefined();
    const redirect = await request.get('/', {
      headers: { 'accept-language': 'en' },
      maxRedirects: 0,
    });
    expect(redirect.status()).toBe(302);
    expect(redirect.headers()['location']).toBe('/en');

    const response = await request.get('/en');
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html).toContain('ng-server-context="ssr"');
    expect(html).toContain('<html lang="en"');
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    const settings = await request.get('/api/site');
    expect(settings.status()).toBe(200);
    const site = (await settings.json()) as HomeSite;
    const home = expectHomeContent(
      html,
      STARTER_PRESENTATION,
      process.env['E2E_CONTENT_MODEL'],
      site,
    );
    expect(html).not.toMatch(/<a\b[^>]*href="[^"]*\/styleguide(?:[/"#?])/);
    expect(html).not.toMatch(/href="(?:mailto:|tel:|https:\/\/wa\.me)/);
    expect(html).not.toMatch(/canary-public|demo-studio\.invalid|555014[234]/);
    expect(EMAIL.exec(html)?.[0] ?? null).toBeNull();
    expectMasked(html);
    expectNoscriptNote(html, 'en');

    await gotoHydrated(page, '/');
    await expect(page).toHaveURL(/\/en$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('bx-root')).toHaveAttribute('ng-server-context', 'ssr');
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.locator('a[href*="/styleguide"]')).toHaveCount(0);
    if (home === 'managed') {
      await expect(page.locator('bx-managed-page h1')).toHaveText('Home');
      await expect(page.locator('bx-managed-page bx-blocks p')).toHaveText(
        'Welcome to our website.',
      );
      await expect(page.locator('bx-starter-start-page, bx-start-page, bx-tile')).toHaveCount(0);
      return;
    }
    if (home === 'copied') {
      await expect(page.locator('bx-starter-start-page')).toHaveCount(0);
      await expect(page.locator('bx-start-page bx-content-section')).toHaveCount(3);
      const targets = homeTiles(site);
      await expect(page.locator('bx-start-page bx-tile')).toHaveCount(targets.length);
      const links = page.locator('bx-tile a');
      await expect(links).toHaveCount(targets.length);
      for (const [index, target] of targets.entries())
        await expect(links.nth(index)).toHaveAttribute('href', target);
      return;
    }
    // the jump stays in the language and reaches the picture section
    await page.locator('a.action.secondary').click();
    await expect(page).toHaveURL(/\/en#how-it-fits$/);
    await expect(page.locator('#how-it-fits')).toBeInViewport();
    await expect(page.locator('a.action').first()).toHaveAttribute('href', '/admin/login?lang=en');
  });
});
