import { type Browser, type Page, expect } from '@playwright/test';

import { delayLayoutAssets, formatLayoutShift, measureLayoutShift } from './layout-shift';

/** Count network attempts, including a wrong artwork fetched before hydration corrects the DOM. */
function watchArtworks(page: Page, light: string, dark: string): string[] {
  const requests: string[] = [];
  page.on('request', request => {
    if (
      request.resourceType() === 'image' &&
      [light, dark].some(id => request.url().includes(id))
    ) {
      requests.push(request.url());
    }
  });
  return requests;
}

function expectArtworks(requests: readonly string[], selected: string, unused: string): void {
  expect(
    requests.filter(url => url.includes(selected)).length,
    'Selected artwork requests',
  ).toBeGreaterThan(0);
  expect(
    requests.filter(url => url.includes(unused)),
    'Unselected artwork requests',
  ).toEqual([]);
}

/** Fresh contexts and disabled HTTP caching cover the initial parser, hydration and lazy image loads. */
export async function expectColdDarkImages(
  browser: Browser,
  url: string,
  light: string,
  dark: string,
): Promise<void> {
  for (const system of ['light', 'dark'] as const) {
    for (const choice of ['system', system === 'light' ? 'dark' : 'light'] as const) {
      const selected = choice === 'system' ? system : choice;
      const context = await browser.newContext({ colorScheme: system, serviceWorkers: 'block' });
      try {
        if (choice !== 'system') {
          await context.addCookies([{ name: 'bx_scheme', value: choice, url }]);
        }
        const page = await context.newPage();
        const requests = watchArtworks(page, light, dark);
        await delayLayoutAssets(page);
        // The helper installs its buffered observer before navigation, including the first paint.
        const shifts = await measureLayoutShift(page, url);
        expect(shifts.total, `${choice}/${system}: ${formatLayoutShift(shifts, 0.1)}`).toBeLessThan(
          0.1,
        );
        const images = page.locator('bx-blocks img');
        await expect(images).toHaveCount(5);
        const expected = selected === 'dark' ? dark : light;
        for (const image of await images.all()) {
          await expect
            .poll(() => image.evaluate(node => (node as HTMLImageElement).currentSrc))
            .toContain(expected);
        }
        expectArtworks(requests, expected, selected === 'dark' ? light : dark);
      } finally {
        await context.close();
      }
    }
  }

  // With scripts disabled, only the server and the native picture selector can honour the remembered choice.
  const context = await browser.newContext({
    javaScriptEnabled: false,
    colorScheme: 'light',
    serviceWorkers: 'block',
  });
  try {
    await context.addCookies([{ name: 'bx_scheme', value: 'dark', url }]);
    const page = await context.newPage();
    const requests = watchArtworks(page, light, dark);
    await page.goto(url);
    await expect(page.locator('html')).toHaveAttribute('data-scheme', 'dark');
    const pictures = page.locator(
      'bx-blocks :is(bx-image-block, bx-gallery-block, bx-text-image-block) picture',
    );
    await expect(pictures).toHaveCount(4);
    for (const picture of await pictures.all()) {
      const image = picture.locator('img');
      await image.scrollIntoViewIfNeeded();
      await expect(image).toHaveAttribute('src', new RegExp(dark));
      await expect(picture.locator('source[media]')).toHaveCount(0);
      for (const source of await picture.locator('source').all()) {
        await expect(source).toHaveAttribute('srcset', new RegExp(dark));
      }
      await expect
        .poll(() =>
          image.evaluate((node, dark) => {
            const img = node as HTMLImageElement;
            return img.complete && img.naturalWidth > 0 && img.currentSrc.includes(dark);
          }, dark),
        )
        .toBe(true);
    }
    expectArtworks(requests, dark, light);
    const rich = page.locator('bx-rich-text figure picture');
    await expect(rich).toHaveCount(1);
    await expect(rich.locator('source[media]')).toHaveAttribute('media', 'all');
    await expect(rich.locator('img')).toHaveAttribute('src', new RegExp(light));
    await rich.scrollIntoViewIfNeeded();
    await expect
      .poll(() => rich.locator('img').evaluate(node => (node as HTMLImageElement).currentSrc))
      .toContain(dark);
    expectArtworks(requests, dark, light);
  } finally {
    await context.close();
  }
}
