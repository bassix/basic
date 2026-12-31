import { expect, type Locator, type Page } from '@playwright/test';

import { isEarlyFormBootstrap } from '../helpers/early-form';
import { FIRST_LOCALE } from '../helpers/site-languages';
import { drainGuideRoutes, test } from '../helpers/styleguide';
import { styleguideText } from '../helpers/styleguide-text';

const SLOW_CONNECTION = {
  offline: false,
  latency: 562,
  downloadThroughput: 180_000,
  uploadThroughput: 180_000,
};
const HYDRATION_TIMEOUT = 120_000;
const TEST_TIMEOUT = 180_000;
const CPU_SLOWDOWN = 4;

test.afterEach(drainGuideRoutes);
test.use({ viewport: { width: 1440, height: 900 } });

async function clickServerControl(page: Page, control: Locator): Promise<void> {
  await expect(control).toHaveAttribute('jsaction', /click:/);
  await expect(control).toHaveAttribute('ngb', /d\d+/);
  await control.scrollIntoViewIfNeeded();
  const box = await control.boundingBox();
  if (!box) throw new Error('The server-rendered control has no hit target');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

for (const connection of ['unthrottled', 'slow'] as const) {
  for (const example of ['tabs', 'button', 'build-outs', 'build-outs-keyboard'] as const) {
    test(`one early ${example} click survives ${connection} interaction hydration (#1982)`, async ({
      page,
    }) => {
      test.setTimeout(TEST_TIMEOUT);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      if (connection === 'slow') {
        await cdp.send('Network.emulateNetworkConditions', SLOW_CONNECTION);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
      }

      // Hold application scripts until the click, so a fast host cannot hydrate before the test acts.
      let releaseScripts: (() => void) | undefined;
      const scriptsReady = new Promise<void>(resolve => {
        releaseScripts = resolve;
      });
      await page.route(/\.js(?:\?|$)/, async route => {
        if (!isEarlyFormBootstrap(route.request().url())) await scriptsReady;
        await route.continue();
      });

      try {
        const buildOut = example.startsWith('build-outs');
        const path = buildOut
          ? 'build-outs'
          : 'components/' + (example === 'tabs' ? 'navigation' : 'actions');
        const response = await page.goto(`/${FIRST_LOCALE}/styleguide/${path}`, {
          waitUntil: 'commit',
          timeout: HYDRATION_TIMEOUT,
        });
        expect(response?.status()).toBe(200);
        // Unlike normal interaction specs, this test must act before application hydration.
        await page.waitForFunction(
          () => {
            const early = (window as Window & { _ejsas?: Record<string, unknown> })._ejsas;
            return document.readyState !== 'loading' && Object.keys(early ?? {}).length > 0;
          },
          undefined,
          { timeout: HYDRATION_TIMEOUT },
        );

        const tabs = page
          .locator(
            buildOut ? '#build-outs-deferred-interaction bx-tabs' : '#navigation-tabs bx-tabs',
          )
          .first();
        const secondTab = tabs.getByRole('tab').nth(1);
        const counter = page.getByTestId('presses');
        const button = counter.locator('xpath=preceding-sibling::bx-button//button');
        const control = example !== 'button' ? secondTab : button;
        const rowBefore = example !== 'button' ? await tabs.locator('.list').boundingBox() : null;
        if (example !== 'button') {
          await expect(secondTab).toHaveAttribute('aria-selected', 'false');
        } else {
          await expect(counter).toHaveText(
            styleguideText(FIRST_LOCALE, 'actions.try.count', { count: 0 }),
          );
        }

        if (example === 'build-outs-keyboard') {
          await control.focus();
          await control.press('Enter');
        } else {
          await clickServerControl(page, control);
        }
        releaseScripts?.();

        if (example !== 'button') {
          await expect(secondTab).toHaveAttribute('aria-selected', 'true', {
            timeout: HYDRATION_TIMEOUT,
          });
          await expect(tabs.getByRole('tabpanel')).toHaveCount(1);
          if (buildOut) {
            await expect(page.locator('bx-build-out-deferred-demo').first()).toHaveAttribute(
              'data-selections',
              '1',
            );
          }
          await expect(tabs.getByRole('tabpanel')).toHaveAttribute(
            'aria-labelledby',
            (await secondTab.getAttribute('id')) ?? '',
          );
          const rowAfter = await tabs.locator('.list').boundingBox();
          expect(rowAfter?.width).toBe(rowBefore?.width);
          expect(rowAfter?.height).toBe(rowBefore?.height);
          await expect(tabs.locator('.bx-no-js').first()).toBeHidden();
        } else {
          await expect(counter).toHaveText(
            styleguideText(FIRST_LOCALE, 'actions.try.count', { count: 1 }),
            { timeout: HYDRATION_TIMEOUT },
          );
          await expect(control).not.toHaveAttribute('jsaction');
          await button.click();
          await expect(counter).toHaveText(
            styleguideText(FIRST_LOCALE, 'actions.try.count', { count: 2 }),
          );
        }
      } finally {
        releaseScripts?.();
        await page.unrouteAll({ behavior: 'wait' });
        await cdp.detach();
      }
    });
  }
}
