import { type Page, expect, test } from '@playwright/test';

import { alignedSection } from '../helpers/aligned-section';
import { waitForHydratedPicture } from '../helpers/browser';

// The thanks page after a send inside the app (#481), on screen and on paper, light and dark. The visual run has no
// backend, so the two requests of the form are answered here; the clock and the time zone are fixed, so the time of
// sending is the same in every run. References are taken in the pinned container of bin/e2e-visual.sh only.
const TOKEN = { ts0: 1_793_780_000, ts: 1_793_780_000, nonce: 'a'.repeat(32), sig: 'b'.repeat(64) };

test.use({ timezoneId: 'Europe/Berlin' });

async function send(page: Page, scheme: 'light' | 'dark'): Promise<void> {
  await page.clock.setFixedTime(new Date('2026-11-04T09:30:00Z'));
  await page.context().addCookies([
    { name: 'bx_theme', value: 'basic', url: 'http://localhost' },
    { name: 'bx_scheme', value: scheme, url: 'http://localhost' },
  ]);
  await page.route('**/api/forms/token?*', route => route.fulfill({ json: TOKEN }));
  await page.route('**/api/contact', route =>
    route.fulfill({ status: 202, json: { status: 'accepted' } }),
  );
  await page.goto('/en/contact');
  await waitForHydratedPicture(page);
  const contactForm = page.locator('bx-contact-form form');
  await contactForm.getByLabel('Name').fill('Ada Lovelace');
  await contactForm.getByLabel('E-mail address').fill('ada@example.org');
  await contactForm.getByLabel('Subject (optional)').fill('A website for the studio');
  await contactForm
    .getByLabel('Message')
    .fill('Hello,\n\nwe would like to talk about a new website.\nCould you call us next week?');
  await expect(contactForm.locator('input[name="consent"]')).toHaveCount(0);
  await contactForm.getByRole('button', { name: 'Send message' }).click();
  await expect(page).toHaveURL(/\/en\/contact\/thanks$/, { timeout: 15_000 });
  await expect(page.getByRole('region', { name: 'Your request' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  // as in components.spec.ts: the header does not stick and the texture (noise) is left out of the capture
  await page.getByRole('banner').evaluate(header => {
    header.style.setProperty('position', 'static', 'important');
  });
  await page.addStyleTag({
    content: `
      body::before { display: none !important; }
    `,
  });
  await page.mouse.move(0, 0);
}

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme} contact thanks page with the summary`, async ({ page }) => {
    await send(page, scheme);
    await expect(await alignedSection(page.locator('main'))).toHaveScreenshot(
      `contact-thanks-${scheme}.png`,
    );
  });

  test(`${scheme} contact thanks page at 360px`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 900 });
    await send(page, scheme);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Thank you!');
    await expect(page.locator('.summary dt').filter({ hasText: /^Subject$/ })).toBeVisible();
    await expect(await alignedSection(page.locator('main'))).toHaveScreenshot(
      `contact-thanks-mobile-${scheme}.png`,
    );
  });

  test(`${scheme} contact thanks page printed: only the summary, dark on white`, async ({
    page,
  }) => {
    await send(page, scheme);
    await page.emulateMedia({ media: 'print' });
    await expect(page.getByRole('banner')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Print' })).toBeHidden();
    await expect(page).toHaveScreenshot(`contact-thanks-print-${scheme}.png`, { fullPage: true });
  });
}
