import { expect, type Page } from '@playwright/test';

import { settled } from './layout';

const NOTICE_VIEWPORT_FRACTION = 0.5;
const SUBPIXEL_TOLERANCE = 1;

/** Expanded categories and saved choices keep enough footer clearance without shrinking visible space. */
export async function expectConsentLayout(page: Page): Promise<void> {
  const notice = page.getByRole('region', { name: 'Cookie notice', exact: true });
  const host = page.locator('bx-cookie-notice-host');
  const frame = host.locator('bx-page-frame');
  const shellGeometry = async (): Promise<readonly number[]> =>
    page
      .getByRole('main')
      .or(page.getByRole('contentinfo'))
      .evaluateAll(elements =>
        elements.flatMap(element => {
          const bounds = element.getBoundingClientRect();
          return [bounds.y + window.scrollY, bounds.height];
        }),
      );
  const checkVisible = async (): Promise<void> => {
    await settled(page, { animationFrames: true });
    const reservation = await host.boundingBox();
    const overlay = await frame.boundingBox();
    if (!reservation || !overlay) throw new Error('The consent layout boxes are missing.');
    const viewportHeight = await page.evaluate(() => window.innerHeight);
    const maximumHeight = viewportHeight * NOTICE_VIEWPORT_FRACTION;
    expect(reservation.height + SUBPIXEL_TOLERANCE).toBeGreaterThanOrEqual(overlay.height);
    expect(reservation.height).toBeLessThanOrEqual(maximumHeight);
    if (reservation.y >= viewportHeight) {
      expect(reservation.height).toBeCloseTo(overlay.height, 0);
    }
    expect(overlay.height).toBeLessThanOrEqual(maximumHeight);
    await expect(frame).toHaveCSS('position', 'fixed');
    expect(overlay.y + overlay.height).toBe(viewportHeight);
    expect(await shellGeometry()).toEqual(baseline);
    expect(await notice.evaluate(element => element.scrollWidth)).toBe(
      await notice.evaluate(element => element.clientWidth),
    );
  };

  await expect(notice).toBeVisible();
  const baseline = await shellGeometry();
  await checkVisible();
  await notice.getByRole('button', { name: 'Choose', exact: true }).click();
  await expect(notice.getByRole('switch', { name: 'External media', exact: true })).toBeVisible();
  await checkVisible();
  await notice.getByRole('button', { name: 'Accept all', exact: true }).click();
  await expect(notice).toHaveCount(0);
  await page.getByRole('button', { name: 'Cookie settings', exact: true }).click();
  await expect(notice.getByRole('switch', { name: 'External media', exact: true })).toBeChecked();
  await checkVisible();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await settled(page, { animationFrames: true });
  const footer = await page.getByRole('contentinfo').boundingBox();
  const overlay = await frame.boundingBox();
  if (!footer || !overlay) throw new Error('Footer clearance boxes are missing.');
  expect(footer.y + footer.height).toBeLessThanOrEqual(overlay.y + 1);
  const endPosition = await page.evaluate(() => window.scrollY);
  const endGeometry = await shellGeometry();
  const endReservation = await host.boundingBox();
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await checkVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(endPosition);
  expect(await shellGeometry()).toEqual(endGeometry);
  expect(await host.boundingBox()).toEqual(endReservation);
  await notice.getByRole('button', { name: 'Necessary only', exact: true }).click();
  await expect(notice).toHaveCount(0);
  await page.getByRole('button', { name: 'Cookie settings', exact: true }).click();
  await expect(
    notice.getByRole('switch', { name: 'External media', exact: true }),
  ).not.toBeChecked();
  await checkVisible();
  await notice.getByRole('button', { name: 'Necessary only', exact: true }).click();
  await expect(notice).toHaveCount(0);
  await page.getByRole('contentinfo').scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: 'Cookie settings', exact: true })).toBeInViewport();
}
