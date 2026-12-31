import { expect } from '@playwright/test';

import { alignedSection } from '../helpers/aligned-section';
import { gotoHydrated } from '../helpers/browser';
import { drainGuideRoutes, test } from '../helpers/styleguide';

test.afterEach(drainGuideRoutes);
test.use({ reducedMotion: 'reduce' });

// Capture references only through bin/e2e-visual.sh in the project's pinned Playwright container.
for (const scheme of ['light', 'dark'] as const) {
  test(`image carousel reflows at 200 percent text in ${scheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page
      .context()
      .addCookies([{ name: 'bx_scheme', value: scheme, url: 'http://localhost' }]);
    await page.addInitScript(() => {
      document.documentElement.style.fontSize = '200%';
    });
    await gotoHydrated(page, '/en/styleguide/components/media');
    await expect(page.locator('[data-fixture]')).toHaveCount(4);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    for (const fixture of await page.locator('[data-fixture]').all()) {
      const control = fixture.locator('.opener button');
      const box = await control.boundingBox();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      const thumbnail = await fixture.getByRole('tab').first().boundingBox();
      expect(thumbnail?.width ?? 0).toBeGreaterThanOrEqual(64);
      expect(thumbnail?.height ?? 0).toBeGreaterThanOrEqual(64);
      expect(
        await fixture
          .locator('.position')
          .evaluateAll(nodes =>
            nodes.every(
              node =>
                node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight,
            ),
          ),
      ).toBe(true);
    }
  });
  for (const width of [390, 768, 1024, 1440]) {
    test(`image carousel ${width} ${scheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.context().addCookies([
        { name: 'bx_theme', value: 'basic', url: 'http://localhost' },
        { name: 'bx_scheme', value: scheme, url: 'http://localhost' },
      ]);
      await gotoHydrated(page, '/en/styleguide/components/media');
      await expect(page.locator('[data-fixture]')).toHaveCount(4);
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator('[data-fixture="failed"] .message').first()).toHaveText(
        'This image could not load.',
      );
      for (const name of ['one', 'five', 'forty', 'failed']) {
        const fixture = page.locator(`[data-fixture="${name}"]`);
        await fixture.scrollIntoViewIfNeeded();
        if (name !== 'one') {
          await expect(fixture.locator('.position')).toHaveText(
            `Image 1 of ${name === 'five' ? 5 : name === 'forty' ? 40 : 2}`,
          );
        }
        await expect
          .poll(() =>
            fixture
              .locator('.track')
              .evaluate(node => Math.round(node.scrollLeft / node.clientWidth)),
          )
          .toBe(name === 'one' ? 0 : 1);
        await fixture
          .locator('[role="tabpanel"]:not([aria-hidden]) img, .thumbnail img')
          .evaluateAll(images =>
            Promise.all(
              images.map(image => {
                const picture = image as HTMLImageElement;
                picture.loading = 'eager';
                return picture.decode();
              }),
            ),
          );
        const stage = fixture.locator('.stage').first();
        const box = await stage.boundingBox();
        expect(box).not.toBeNull();
        expect(Math.abs((box?.width ?? 0) - (box?.height ?? 0))).toBeLessThanOrEqual(1);
        if (name === 'five') {
          await fixture.locator('.opener button').focus();
          for (const [index, dimensions] of [
            [800, 800],
            [1600, 900],
            [800, 1200],
          ].entries()) {
            if (index > 0) await page.keyboard.press('ArrowRight');
            await expect(fixture.locator('.position')).toHaveText(`Image ${index + 1} of 5`);
            await expect
              .poll(() =>
                fixture
                  .locator('.track')
                  .evaluate(node => Math.round(node.scrollLeft / node.clientWidth)),
              )
              .toBe(index + 1);
            const image = fixture.locator('[role="tabpanel"]:not([aria-hidden]) img');
            await expect(image).toHaveAttribute('width', String(dimensions[0]));
            await expect(image).toHaveAttribute('height', String(dimensions[1]));
            // With a srcset of width descriptors the browser divides the natural size by the chosen density (the
            // `sizes` slot), so only the aspect ratio of the decoded image is the stable fact.
            expect(
              await image.evaluate(async node => {
                const picture = node as HTMLImageElement;
                await picture.decode();
                return Math.round((picture.naturalWidth / picture.naturalHeight) * 100) / 100;
              }),
            ).toBe(Math.round(((dimensions[0] ?? 1) / (dimensions[1] ?? 1)) * 100) / 100);
            expect(await stage.boundingBox()).toEqual(box);
          }
          await page.keyboard.press('End');
          await expect(fixture.locator('.position')).toHaveText('Image 5 of 5');
          expect(await stage.boundingBox()).toEqual(box);
          await page.keyboard.press('Home');
          await expect(fixture.locator('.position')).toHaveText('Image 1 of 5');
          await expect
            .poll(() =>
              fixture
                .locator('.track')
                .evaluate(node => Math.round(node.scrollLeft / node.clientWidth)),
            )
            .toBe(1);
        }
        await expect(await alignedSection(fixture)).toHaveScreenshot(
          `image-carousel-${name}-${width}-${scheme}.png`,
          {
            animations: 'disabled',
          },
        );
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    });
  }
}
