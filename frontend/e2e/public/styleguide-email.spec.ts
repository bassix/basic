import { appendFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, type Page } from '@playwright/test';

import { type AdminAccount } from '../helpers/admin';
import { clickIntoNewTab, gotoHydrated, test } from '../helpers/browser';
import { resetLimits } from '../helpers/native';
import { qaAccount, signInQa } from '../helpers/qa-account';
import { createAdmin, REAL_ADMIN, SITE_ORIGIN, signIn } from '../helpers/real-admin';

const evidence = process.env['UX_EVIDENCE_DIR'];
let account: AdminAccount;

test.use({ trace: 'off', video: 'off' });
test.beforeAll(() => {
  account = evidence ? qaAccount() : createAdmin('styleguide-email');
});
test.beforeEach(() => resetLimits());

async function capture(page: Page, name: string, action: string, result: string): Promise<void> {
  if (!evidence) return;
  const dir = resolve(evidence);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({
    path: resolve(dir, `${name}.png`),
    animations: 'disabled',
    mask: [page.locator('input[type="password"], input[type="email"], bx-menu-button.user')],
  });
  appendFileSync(
    resolve(dir, 'steps.md'),
    `- ${name}: ${action} → ${result}. Screenshot: ${name}.png\n`,
  );
}

for (const width of [390, 1440]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`email journey: signed-in admin and website at ${width}, ${scheme}`, {
      tag: '@starter-demo',
    }, async ({ page: adminPage }) => {
      let page = adminPage;
      test.setTimeout(120_000);
      const prefix = `${width}-${scheme}`;
      await page.setViewportSize({ width, height: 900 });
      await page.context().addCookies([{ name: 'bx_scheme', value: scheme, url: SITE_ORIGIN }]);
      // Join the native ports for the real admin's relative style-guide link, as nginx does in deployment.
      await page.context().route(
        url =>
          url.origin === new URL(REAL_ADMIN).origin && /^\/[a-z]{2}\/styleguide/.test(url.pathname),
        route => {
          const url = new URL(route.request().url());
          return route.fulfill({
            status: 302,
            headers: { location: `${SITE_ORIGIN}${url.pathname}${url.search}${url.hash}` },
          });
        },
      );
      if (evidence) await signInQa(page, account);
      else await signIn(page, account);
      await expect(page.locator('bx-admin-frame main h1')).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-scheme', scheme);
      await capture(
        page,
        `${prefix}-01-admin`,
        'Sign in through the website with the local QA administrator from the private registry',
        'The real signed-in administration opens',
      );
      await page.locator('bx-menu-button.user > button').click();
      await expect(page.locator('bx-menu-button.user a.styleguide')).toHaveAttribute(
        'target',
        '_blank',
      );
      page = await clickIntoNewTab(page, page.locator('bx-menu-button.user a.styleguide'));
      await expect(page.locator('bx-styleguide-layout .intro h1')).toHaveText('Style guide');
      await capture(
        page,
        `${prefix}-02-website`,
        'Open Style guide from the administration account menu',
        'The website style-guide overview opens with the authenticated session',
      );
      if (width < 1024) await page.getByRole('button', { name: 'Contents', exact: true }).click();
      const emailLink = page.locator('bx-styleguide-toc a.page', { hasText: /^Email$/ });
      await expect(emailLink).toHaveCount(1);
      await emailLink.click();
      const template = page.locator('[data-testid="mail-template"] select');
      const locale = page.locator('[data-testid="mail-locale"] select');
      // The page holds further mail-preview examples (scheme, width, inbox; #1475): the journey is about the
      // picker example, the part that contains the template picker.
      const example = page
        .locator('bx-styleguide-section .part')
        .filter({ has: page.locator('[data-testid="mail-template"]') });
      const iframe = example.locator('[data-testid="email-frame"]');
      const plainText = example.locator('[data-testid="email-text"]');
      const catalogue = await page.request
        .get(`${SITE_ORIGIN}/api/admin/mail-previews`)
        .then(async response => (await response.json()) as { templates: readonly string[] });
      const site = await page.request
        .get(`${SITE_ORIGIN}/api/site`)
        .then(async response => (await response.json()) as { defaultLocale: string });
      await expect(template).toHaveValue(catalogue.templates[0] ?? '');
      await expect(locale).toHaveValue(site.defaultLocale);
      await expect(iframe).toHaveAttribute(
        'srcdoc',
        new RegExp(`<html lang="${site.defaultLocale}"`),
      );
      await expect(iframe).toHaveAttribute('sandbox', '');
      const response = await page.request
        .get(
          `${SITE_ORIGIN}/api/admin/mail-previews/${catalogue.templates[0]}/${site.defaultLocale}`,
        )
        .then(async answer => (await answer.json()) as { subject: string; text: string });
      await expect(page.locator('[data-testid="mail-subject"]')).toHaveText(response.subject);
      await expect(plainText).toHaveText(response.text);
      await page.locator('bx-styleguide-layout .intro').scrollIntoViewIfNeeded();
      await capture(
        page,
        `${prefix}-03-default`,
        'Choose the single Email navigation entry',
        `First template ${catalogue.templates[0]}, site default ${site.defaultLocale}, subject and real Twig preview agree`,
      );
      await template.selectOption('contact-confirmation');
      await locale.selectOption('de');
      await expect(iframe).toHaveAttribute('srcdoc', /<html lang="de"/);
      const changed = await page.request
        .get(`${SITE_ORIGIN}/api/admin/mail-previews/contact-confirmation/de`)
        .then(async answer => (await answer.json()) as { subject: string; text: string });
      await expect(page.locator('[data-testid="mail-subject"]')).toHaveText(changed.subject);
      await expect(plainText).toHaveText(changed.text);
      await expect(page).toHaveURL(/template=contact-confirmation&locale=de/);
      const shared = page.url();
      const subject = await page.locator('[data-testid="mail-subject"]').textContent();
      await capture(
        page,
        `${prefix}-04-changed`,
        'Select Contact confirmation and DE',
        'Both pickers, subject, server preview and shareable URL switch together',
      );
      await gotoHydrated(page, '/en/styleguide');
      await page.goto(shared);
      await expect(template).toHaveValue('contact-confirmation');
      await expect(locale).toHaveValue('de');
      await expect(page.locator('[data-testid="mail-subject"]')).toHaveText(subject ?? '');
      await expect(iframe).toHaveAttribute('srcdoc', /<html lang="de"/);
      const layout = await example.locator('.previews').evaluate(element => {
        const children = Array.from(element.children, child => child.getBoundingClientRect());
        return {
          first: { x: children[0]?.x ?? 0, y: children[0]?.y ?? 0 },
          second: { x: children[1]?.x ?? 0, y: children[1]?.y ?? 0 },
        };
      });
      if (width >= 1280) {
        expect(Math.abs(layout.first.y - layout.second.y)).toBeLessThan(2);
        expect(layout.second.x).toBeGreaterThan(layout.first.x);
      } else expect(layout.second.y).toBeGreaterThan(layout.first.y);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await capture(
        page,
        `${prefix}-05-restored`,
        'Open the copied link after leaving the page',
        'The same Contact confirmation/DE mail reopens; responsive layout has no page overflow',
      );
      if (width < 1024) {
        await plainText.scrollIntoViewIfNeeded();
        await capture(
          page,
          `${prefix}-06-text`,
          'Scroll from HTML to plain text on mobile',
          'The plain-text part is below the HTML, wrapped within the page',
        );
      }
      await page.unrouteAll({ behavior: 'wait' });
    });
  }
}
