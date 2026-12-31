import { type Page, expect } from '@playwright/test';

import { setScheme } from '../helpers/axe';
import { waitForHydratedPicture } from '../helpers/browser';
import { drainGuideRoutes, test } from '../helpers/styleguide';

test.afterEach(drainGuideRoutes);

interface Layout {
  readonly frame: number;
  readonly scrolls: boolean;
  readonly textImageColumns: number;
  readonly galleryColumns: number;
}

const frame = (page: Page) =>
  page.locator('#blocks-textImage [data-scheme="light"] bx-block-preview-frame');
const galleryFrame = (page: Page) =>
  page.locator('#blocks-gallery [data-scheme="light"] bx-block-preview-frame');

async function layoutAt(page: Page, width: 390 | 1024 | 1440): Promise<Layout> {
  await page
    .getByRole('group', { name: 'Preview width in pixels', exact: true })
    .getByRole('button', { name: String(width), exact: true })
    .click();
  await expect(frame(page)).toHaveAttribute('data-width', String(width));
  await expect(galleryFrame(page)).toHaveAttribute('data-width', String(width));
  const textImage = await frame(page).evaluate(host => {
    const stage = host.querySelector('.stage');
    const block = host.querySelector('bx-text-image-block');
    if (stage === null || block === null) throw new Error('Missing text/image specimen');
    return {
      frame: Math.round(host.querySelector('.frame')?.getBoundingClientRect().width ?? 0),
      scrolls: stage.scrollWidth > stage.clientWidth,
      textImageColumns: getComputedStyle(block).gridTemplateColumns.split(' ').length,
    };
  });
  const galleryColumns = await galleryFrame(page)
    .locator('bx-gallery-block .images')
    .evaluate(images => getComputedStyle(images).gridTemplateColumns.split(' ').length);
  return { ...textImage, galleryColumns };
}

test.beforeEach(async ({ page }) => {
  await page.goto('/en/styleguide/components/cms');
  await expect(frame(page)).toBeVisible();
  await waitForHydratedPicture(page);
});

test('picture specimens keep their declared artwork when the page scheme changes', async ({
  page,
}) => {
  const selections = new Map<string, readonly string[]>();
  for (const pageScheme of ['light', 'dark'] as const) {
    await setScheme(page, pageScheme);
    for (const type of ['image', 'textImage', 'gallery']) {
      for (const scheme of ['light', 'dark']) {
        const specimen = page.locator(`#blocks-${type} [data-scheme="${scheme}"]`);
        const images = specimen.locator('picture img');
        await expect(images).toHaveCount(type === 'gallery' ? 3 : 1);
        for (const image of await images.all()) {
          await image.scrollIntoViewIfNeeded();
          await expect
            .poll(() =>
              image.evaluate(node => {
                const img = node as HTMLImageElement;
                return img.complete && img.naturalWidth > 0;
              }),
            )
            .toBe(true);
        }
        const sources = await images.evaluateAll(nodes =>
          nodes.map(node => (node as HTMLImageElement).currentSrc),
        );
        const key = `${type}/${scheme}`;
        if (pageScheme === 'light') selections.set(key, sources);
        expect(sources).toEqual(selections.get(key));
        if (scheme === 'dark') expect(sources).not.toEqual(selections.get(`${type}/light`));
        await expect(specimen.locator('source[media]')).toHaveCount(0);
      }
    }
    await expect(page.locator('html')).toHaveAttribute('data-scheme', pageScheme);
  }
});

test('a 390 px preview is 390 px wide and stacks the blocks on a 1024 px window', async ({
  page,
}) => {
  expect(page.viewportSize()?.width).toBe(1024);

  expect(await layoutAt(page, 390)).toEqual({
    frame: 390,
    scrolls: false,
    textImageColumns: 1,
    galleryColumns: 2,
  });
});

test('a 1440 px preview is 1440 px wide on a 1024 px window, scrolls and has the desktop layout', async ({
  page,
}) => {
  expect(await layoutAt(page, 1440)).toEqual({
    frame: 1440,
    scrolls: true,
    textImageColumns: 2,
    galleryColumns: 3,
  });
});

test('a 1024 px preview is 1024 px wide, not narrower by the padding around it', async ({
  page,
}) => {
  expect(await layoutAt(page, 1024)).toEqual({
    frame: 1024,
    scrolls: true,
    textImageColumns: 2,
    galleryColumns: 3,
  });
});

test('a preview wider than a narrow window still lays the blocks out for its own width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 600, height: 800 });

  expect(await layoutAt(page, 1440)).toMatchObject({
    frame: 1440,
    textImageColumns: 2,
    galleryColumns: 3,
  });
});

test('without a frame the window decides, as on the public site', async ({ page }) => {
  const textImageColumns = await frame(page).evaluate(host => {
    const blocks = host.querySelector('bx-blocks');
    if (blocks === null) throw new Error('Missing text/image specimen');
    host.replaceWith(blocks);
    const block = blocks.querySelector('bx-text-image-block');
    if (block === null) throw new Error('Missing text/image block');
    return getComputedStyle(block).gridTemplateColumns.split(' ').length;
  });
  const galleryColumns = await galleryFrame(page).evaluate(host => {
    const blocks = host.querySelector('bx-blocks');
    if (blocks === null) throw new Error('Missing gallery specimen');
    host.replaceWith(blocks);
    const images = blocks.querySelector('bx-gallery-block .images');
    if (images === null) throw new Error('Missing gallery images');
    return getComputedStyle(images).gridTemplateColumns.split(' ').length;
  });
  expect({ textImage: textImageColumns, gallery: galleryColumns }).toEqual({
    textImage: 2,
    gallery: 3,
  });
});
