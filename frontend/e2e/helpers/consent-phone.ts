import { expect, type Locator, type Page } from '@playwright/test';

import { pageSegments } from '../../libs/core/i18n/src/legal-slugs';
import { cutEdges, type Edges } from '../../libs/core/testing/cut-edges';

import { gotoHydrated } from './browser';
import { settled } from './layout';
import { publicTranslation } from './public-translations';
import { ENABLED_LOCALES, FIRST_LOCALE } from './site-languages';

const COMPACT_VIEWPORT_FRACTION = 0.4;

/**
 * The focused control is visible as a whole. The browser reports the part that neither the viewport nor a scrolling
 * container cuts off; each edge is compared on its own, because a ratio of the areas hides clipping at the sides. That
 * report ignores transparency and whatever lies on top, so the point in the middle must belong to the control as well.
 */
async function expectWhollyVisible(control: Locator): Promise<void> {
  await expect
    .poll(async () => {
      const { box, visible, onTop } = await control.evaluate(
        element =>
          new Promise<{ box: Edges; visible: Edges; onTop: boolean }>(resolve => {
            const edges = ({ left, top, right, bottom }: DOMRectReadOnly): Edges => ({
              left,
              top,
              right,
              bottom,
            });
            const observer = new IntersectionObserver(([entry]) => {
              observer.disconnect();
              if (!entry) return;
              const { left, top, width, height } = entry.boundingClientRect;
              const middle = document.elementFromPoint(left + width / 2, top + height / 2);
              resolve({
                box: edges(entry.boundingClientRect),
                visible: edges(entry.intersectionRect),
                onTop:
                  element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
                  element.contains(middle),
              });
            });
            observer.observe(element);
          }),
      );
      const cut = cutEdges(box, visible);

      return cut.length === 0 && !onTop ? ['the control is covered or transparent'] : cut;
    })
    .toEqual([]);
}

/** The German default fits a phone; enlarged copy and video actions remain reachable without horizontal clipping. */
export async function expectConsentPhone(page: Page, videoPath: string): Promise<void> {
  await page.context().clearCookies({ name: 'bx_consent' });
  await page.setViewportSize({ width: 390, height: 844 });
  const locale = ENABLED_LOCALES.includes('de') ? 'de' : FIRST_LOCALE;
  await gotoHydrated(page, `/${locale}/${pageSegments('legal-notice', locale).join('/')}`);
  await settled(page, { animationFrames: true });
  const host = page.locator('bx-cookie-notice-host');
  const frame = host.locator('bx-page-frame');
  await expect(frame).toHaveCSS('position', 'fixed');
  const compact = await frame.boundingBox();
  if (!compact) throw new Error('The consent notice has no box.');
  expect(compact.height).toBeLessThanOrEqual(844 * COMPACT_VIEWPORT_FRACTION);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  const actions = host.locator('.actions button');
  const reject = await actions.nth(0).boundingBox();
  const accept = await actions.nth(1).boundingBox();
  const choose = await actions.nth(2).boundingBox();
  if (!reject || !accept || !choose) throw new Error('The compact action boxes are missing.');
  expect(reject.y).toBe(accept.y);
  expect(reject.width).toBe(accept.width);
  expect(choose.y).toBeGreaterThan(reject.y);

  const text = (key: string): string => publicTranslation(FIRST_LOCALE, 'consent.' + key);
  for (const largeText of [false, true]) {
    if (largeText) {
      await page.addInitScript(() => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync('html{font-size:200% !important}');
        document.adoptedStyleSheets = [sheet];
      });
    }
    await page.context().clearCookies({ name: 'bx_consent' });
    await page.setViewportSize({ width: largeText ? 390 : 320, height: 844 });
    await gotoHydrated(page, videoPath);
    // A font that arrives after a control has the focus moves it, and the browser does not scroll again.
    await settled(page, { animationFrames: true });
    // Without this the second round could repeat the first one unnoticed.
    if (largeText) await expect(page.locator('html')).toHaveCSS('font-size', '32px');
    await expect(frame).toHaveCSS('position', 'fixed');
    await host.getByRole('button', { name: text('choose'), exact: true }).click();
    const external = host.getByRole('switch', { name: text('external'), exact: true });
    await external.focus();
    await expect(external).toBeFocused();
    await expectWhollyVisible(host.locator('bx-switch .track'));
    await page.keyboard.press('Tab');
    const save = host.getByRole('button', { name: text('save'), exact: true });
    await expect(save).toBeFocused();
    await expectWhollyVisible(save);
    await save.press('Enter');
    await expect(host.locator('bx-cookie-notice')).toHaveCount(0);

    const placeholder = page.locator('bx-external-media');
    // Both actions by name: a loop over the buttons that happen to be there would pass without any.
    for (const action of ['load', 'always']) {
      const button = placeholder.getByRole('button', { name: text(action), exact: true });
      await button.focus();
      await expect(button).toBeFocused();
      await expectWhollyVisible(button);
      const label = button.locator('.text');
      expect(await label.evaluate(node => node.clientWidth)).toBeGreaterThan(0);
      expect(await label.evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(
        await label.evaluate(node => node.clientWidth),
      );
    }
    expect(await placeholder.evaluate(node => node.scrollWidth)).toBe(
      await placeholder.evaluate(node => node.clientWidth),
    );
  }
}
