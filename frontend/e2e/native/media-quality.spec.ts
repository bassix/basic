import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, type Locator, type Page } from '@playwright/test';

import { type MediaAsset } from '../../libs/core/contexts/media/api/admin/media';
import { adminText } from '../helpers/admin-text';
import { test } from '../helpers/blog-fixture';
import { expectedRefusal, gotoHydrated } from '../helpers/browser';
import {
  blogAddress,
  openBlogListing,
  type OwnedContentPlacement,
  removeContentPlacements,
} from '../helpers/managed-pages';
import { createAdmin, REAL_ADMIN, signIn } from '../helpers/real-admin';
import { FIRST_LOCALE } from '../helpers/site-languages';

const evidence = process.env['QUALITY_EVIDENCE_DIR'];
test.use({
  trace: evidence ? 'off' : 'retain-on-failure',
  video: evidence ? 'off' : 'retain-on-failure',
});

async function findImage(page: Page, name: string, id: string): Promise<Locator> {
  await page.goto(new URL('media', REAL_ADMIN).href);
  const library = page.locator('bx-media-browser');
  const response = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/api/admin/media' && url.searchParams.get('q') === name;
  });
  await library.getByRole('searchbox', { name: adminText('media.search'), exact: true }).fill(name);
  expect((await response).status()).toBe(200);
  const row = library.locator(`[data-media-id="${id}"]`);
  await expect(row).toContainText(name);
  return row;
}

async function decoded(image: Locator): Promise<Record<string, string | number>> {
  await expect(image).toBeVisible();
  await image.page().evaluate(async () => {
    await document.fonts.ready;
  });
  let measured: Record<string, string | number> | null = null;
  await expect
    .poll(async () => {
      measured = await image.evaluate(async element => {
        const image = element as HTMLImageElement;
        try {
          await image.decode();
        } catch {
          return null;
        }
        const source = image.currentSrc;
        if (!image.isConnected || !source) return null;
        const response = await fetch(source);
        const blob = await response.blob();
        const bitmap = await createImageBitmap(blob);
        const box = image.getBoundingClientRect();
        if (
          !image.isConnected ||
          image.currentSrc !== source ||
          box.width <= 0 ||
          box.height <= 0
        ) {
          bitmap.close();
          return null;
        }
        const fit = getComputedStyle(image).objectFit;
        const scale =
          fit === 'contain'
            ? Math.min(box.width / bitmap.width, box.height / bitmap.height)
            : fit === 'cover'
              ? Math.max(box.width / bitmap.width, box.height / bitmap.height)
              : null;
        const resource = performance
          .getEntriesByName(image.currentSrc)
          .find(entry => entry.entryType === 'resource') as PerformanceResourceTiming | undefined;
        const result = {
          currentSrc: image.currentSrc,
          decodedWidth: bitmap.width,
          decodedHeight: bitmap.height,
          elementWidth: box.width,
          elementHeight: box.height,
          objectFit: fit,
          renderedWidth: scale === null ? box.width : bitmap.width * scale,
          renderedHeight: scale === null ? box.height : bitmap.height * scale,
          dpr: devicePixelRatio,
          widthAttribute: image.getAttribute('width') ?? '',
          heightAttribute: image.getAttribute('height') ?? '',
          sizes: image.sizes,
          bytes: blob.size,
          transferredBytes: resource?.transferSize ?? 0,
          encodedBodyBytes: resource?.encodedBodySize ?? 0,
        };
        bitmap.close();
        return result;
      });
      return measured !== null;
    })
    .toBe(true);
  if (measured === null) throw new Error('No connected decoded image');
  return measured;
}

async function observeLayoutShift(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.assign(globalThis, { qualityLayoutShift: 0 });
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { hadRecentInput?: boolean; value?: number };
        if (!shift.hadRecentInput)
          Object.assign(globalThis, {
            qualityLayoutShift:
              (Reflect.get(globalThis, 'qualityLayoutShift') as number) + (shift.value ?? 0),
          });
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
}
async function capture(page: Page, name: string, collection = false): Promise<void> {
  if (!evidence) return;
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await page.screenshot({
    path: join(evidence, `${name}.png`),
    animations: 'disabled',
    ...(collection ? { mask: [page.locator('bx-menu-button.user')] } : {}),
  });
}

test('Media v2 selects real original-based pixels for tiles, viewer and public pages at 4K and DPR2', async ({
  page,
  browser,
  blog,
}) => {
  test.setTimeout(240_000);
  if (evidence) mkdirSync(evidence, { recursive: true });
  const account = createAdmin('media-quality');
  await signIn(page, account);
  const origin = new URL(REAL_ADMIN).origin;
  const site = process.env['E2E_BASE_URL'] ?? 'http://localhost:10252';
  const name = `Quality-${Date.now()}`;
  const original = execFileSync(
    'php',
    [
      // The 7680x4320 truecolor canvas alone needs about 133 MB, above the 128 MB default of a PHP CLI: explicit limit.
      '-d',
      'memory_limit=1G',
      '-r',
      `
    $image=imagecreatetruecolor(7680,4320);
    imagefilledrectangle($image,0,0,7679,4319,0x184c54);
    for($y=0;$y<4320;$y+=128)for($x=0;$x<7680;$x+=128){
      $color=(($x*17+$y*23)%256)<<16|(($x+$y*11)%256)<<8|(($x*7+$y)%256);
      imagefilledrectangle($image,$x,$y,$x+119,$y+119,$color);
      imagestring($image,5,$x+8,$y+8,(string)$x.':'.(string)$y,0xffffff);
    }
    for($x=0;$x<7680;$x+=8)imageline($image,$x,2000,$x,2319,($x%16===0)?0xffffff:0x000000);
    imagepng($image,null,6);
  `,
    ],
    { maxBuffer: 20 * 1024 * 1024 },
  );
  const originalHash = createHash('sha256').update(original).digest('hex');
  let id: string | undefined;
  let postId: string | undefined;
  let placement: OwnedContentPlacement | undefined;
  let noTeaserPostId: string | undefined;
  let noTeaserPlacement: OwnedContentPlacement | undefined;
  const results: Record<string, unknown>[] = [];
  const errors: string[] = [];
  const steps: string[] = [];
  const api = async <T>(
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    data?: Record<string, unknown>,
    status = 200,
  ): Promise<T> => {
    const reply = await page.request[method](`${origin}/api/admin/${path}`, {
      headers: {
        Origin: origin,
        'Content-Type': method === 'patch' ? 'application/merge-patch+json' : 'application/json',
      },
      ...(data ? { data } : {}),
    });
    expect(reply.status(), await reply.text()).toBe(status);
    return status === 204 ? (undefined as T) : ((await reply.json()) as T);
  };
  try {
    const reply = await page.request.post(`${origin}/api/admin/media`, {
      headers: { Origin: origin, 'X-Requested-With': 'XMLHttpRequest' },
      multipart: { file: { name: `${name}.png`, mimeType: 'image/png', buffer: original } },
    });
    expect(reply.status()).toBe(202);
    id = ((await reply.json()) as MediaAsset).id;
    await expect
      .poll(async () => (await api<MediaAsset>('get', `media/${id}`)).status, { timeout: 90_000 })
      .toBe('ready');
    let asset = await api<MediaAsset>('get', `media/${id}`);
    expect([asset.width, asset.height]).toEqual([7680, 4320]);
    expect(asset.variants.map(item => item.width)).toEqual([160, 480, 960, 1600, 2560, 3840]);
    expect(asset.variants.every(item => item.url.includes('/preview/v2-'))).toBe(true);
    expect(asset.releaseState).toBe('protected');
    const originalReply = await page.request.get(new URL(asset.originalUrl ?? '', origin).href);
    expect(originalReply.status()).toBe(200);
    expect(
      createHash('sha256')
        .update(await originalReply.body())
        .digest('hex'),
    ).toBe(originalHash);
    await api('patch', `media/${id}`, {
      version: asset.version,
      alt: { [FIRST_LOCALE]: 'Original-based quality calibration grid' },
    });
    const row = await findImage(page, name, id);
    await row.locator('.image-title').click();
    const viewer = page.locator('bx-media-viewer');
    await expect(viewer.locator('.viewer-image')).toBeVisible();
    await viewer
      .getByRole('button', { name: adminText('media.viewer.details'), exact: true })
      .click();
    await viewer
      .getByRole('button', { name: adminText('media.releasePreview'), exact: true })
      .click();
    await expect(viewer.getByText(adminText('media.publicPreview'), { exact: true })).toBeVisible();
    await viewer
      .getByRole('button', { name: adminText('media.viewer.close'), exact: true })
      .click();
    asset = await api<MediaAsset>('get', `media/${id}`);
    const slug = `quality-${Date.now()}`;
    const post = await api<{ id: string }>(
      'post',
      'blog/posts',
      {
        status: 'draft',
        publishedAt: null,
        teaserMediaId: id,
        categoryIds: [],
        tagIds: [],
        translations: [
          {
            locale: FIRST_LOCALE,
            title: name,
            slug,
            excerpt: 'Measured responsive pixels from an unchanged original.',
            bodyMarkdown: `## Calibration\n\nA real released image.\n\n\`\`\`bx-image\n{"id":"${id}","align":"full"}\n\`\`\``,
            seoTitle: null,
            metaDescription: null,
            noindex: false,
            nofollow: false,
          },
        ],
      },
      201,
    );
    postId = post.id;
    placement = await blog.place(postId, slug, name);
    const listing = site + (await blogAddress(page));
    await api('post', `blog/posts/${postId}/publish`, {});
    steps.push(
      'Real upload converts a known7680×4320 original into six finite v2 renditions, original authorized download matches SHA256, and Admin explicitly releases it before publication.',
    );
    const auth = await page.context().storageState();
    const scenarios = [
      { width: 3840, height: 2160, dpr: 1, scheme: 'light' as const },
      { width: 3840, height: 2160, dpr: 2, scheme: 'dark' as const },
      { width: 390, height: 1000, dpr: 1, scheme: 'light' as const },
      { width: 390, height: 1000, dpr: 1, scheme: 'dark' as const },
      { width: 1440, height: 1000, dpr: 1, scheme: 'light' as const },
      { width: 1440, height: 1000, dpr: 1, scheme: 'dark' as const },
    ];
    for (const scenario of scenarios) {
      const context = await browser.newContext({
        viewport: { width: scenario.width, height: scenario.height },
        deviceScaleFactor: scenario.dpr,
        colorScheme: scenario.scheme,
        storageState: auth,
      });
      await context.addCookies([{ name: 'bx_scheme', value: scenario.scheme, url: origin }]);
      const view = await context.newPage();
      view.on('pageerror', error => errors.push(error.message));
      view.on('console', message => {
        if (message.type() === 'error' && !expectedRefusal(message.text(), message.location().url))
          errors.push(message.text());
      });
      const originalRequests: string[] = [];
      view.on('request', request => {
        if (new URL(request.url()).pathname.endsWith('/original'))
          originalRequests.push(request.url());
      });
      await observeLayoutShift(view);
      const currentRow = await findImage(view, name, id);
      const tile = await decoded(currentRow.locator('img'));
      const tileTransfers = await view.evaluate(
        assetId =>
          performance
            .getEntriesByType('resource')
            .filter(entry => entry.name.includes(assetId))
            .map(entry => {
              const resource = entry as PerformanceResourceTiming;
              return {
                initiatorType: resource.initiatorType,
                url: resource.name,
                encodedBytes: resource.encodedBodySize,
                transferredBytes: resource.transferSize,
              };
            })
            .filter(entry => entry.initiatorType === 'img'),
        id,
      );
      expect(
        tileTransfers.filter(
          entry =>
            /[/-]3840\.webp$/.test(entry.url) &&
            entry.encodedBytes > 0 &&
            entry.transferredBytes > 0,
        ),
      ).toEqual([]);
      expect(Number(tile['decodedWidth']), JSON.stringify(tile)).toBeLessThan(3840);
      expect(Number(tile['decodedWidth'])).toBeGreaterThanOrEqual(
        Number(tile['renderedWidth']) * scenario.dpr,
      );
      if (scenario.width === 390 && scenario.scheme === 'light')
        await capture(view, 'gallery-quality-390-light', true);
      await currentRow.locator('.image-title').click();
      const stage = view.locator('bx-media-viewer .viewer-image');
      await expect.poll(() => stage.getAttribute('sizes')).not.toBe('1px');
      const bitmap = await decoded(stage);
      const demand = Number(bitmap['renderedWidth']) * scenario.dpr;
      expect(Number(bitmap['decodedWidth'])).toBeGreaterThanOrEqual(Math.min(3840, demand));
      expect(Number(bitmap['decodedWidth'])).toBeLessThanOrEqual(3840);
      expect(Number(bitmap['renderedWidth'])).toBeLessThanOrEqual(7680);
      const suffix = `${scenario.width}-${scenario.scheme}`;
      if (scenario.width !== 3840 || scenario.dpr === 1)
        await capture(view, `viewer-quality-${suffix}`);
      if (scenario.width === 1440 && scenario.scheme === 'light') {
        await view
          .locator('bx-media-viewer')
          .getByRole('button', { name: adminText('media.viewer.details'), exact: true })
          .click();
        await expect(view.locator('bx-media-viewer .inspector')).toBeVisible();
        await capture(view, 'viewer-quality-inspector-1440-light');
      }
      expect(originalRequests).toEqual([]);
      const cls = await view.evaluate(
        () => Reflect.get(globalThis, 'qualityLayoutShift') as number,
      );
      results.push({
        kind: 'admin',
        ...scenario,
        tile,
        tileTransfers,
        viewer: bitmap,
        requestedPhysicalWidth: demand,
        profileShortfall: Math.max(0, demand - Number(bitmap['decodedWidth'])),
        cls,
        originalRequests: 0,
      });
      await context.close();
      const guest = await browser.newContext({
        viewport: { width: scenario.width, height: scenario.height },
        deviceScaleFactor: scenario.dpr,
        colorScheme: scenario.scheme,
      });
      await guest.addCookies([{ name: 'bx_scheme', value: scenario.scheme, url: site }]);
      const web = await guest.newPage();
      web.on('pageerror', error => errors.push(error.message));
      web.on('console', message => {
        if (message.type() === 'error' && !expectedRefusal(message.text(), message.location().url))
          errors.push(message.text());
      });
      await observeLayoutShift(web);
      await openBlogListing(web, listing);
      const card = web
        .locator('.post-card')
        .filter({ has: web.getByRole('link', { name, exact: true }) });
      const teaser = card.locator('bx-blog-teaser img');
      await teaser.scrollIntoViewIfNeeded();
      const teaserPixels = await decoded(teaser);
      const teaserCls = await web.evaluate(
        () => Reflect.get(globalThis, 'qualityLayoutShift') as number,
      );
      if (scenario.width !== 3840) await capture(web, `public-quality-${suffix}`);
      await card.getByRole('link', { name, exact: true }).click();
      await expect(web.locator('main h1')).toHaveText(name);
      const articlePixels = await decoded(web.locator('bx-blog-teaser img'));
      const bodyPixels = await decoded(web.locator('bx-rich-text .bx-post-image img'));
      expect(Number(articlePixels['decodedWidth'])).toBeGreaterThanOrEqual(
        Math.min(3840, Number(articlePixels['renderedWidth']) * scenario.dpr),
      );
      expect(Number(bodyPixels['decodedWidth'])).toBeGreaterThanOrEqual(
        Math.min(3840, Number(bodyPixels['renderedWidth']) * scenario.dpr),
      );
      expect(
        (await guest.request.get(new URL(asset.originalUrl ?? '', origin).href)).status(),
      ).toBe(401);
      expect(
        (await guest.request.get(new URL(asset.variants[0]?.url ?? '', origin).href)).status(),
      ).toBe(401);
      results.push({
        kind: 'public',
        ...scenario,
        teaser: teaserPixels,
        article: articlePixels,
        body: bodyPixels,
        originalDenied: 401,
        privatePreviewDenied: 401,
        teaserCls,
        articleCls: await web.evaluate(
          () => Reflect.get(globalThis, 'qualityLayoutShift') as number,
        ),
      });
      if (evidence)
        writeFileSync(
          join(evidence, 'early-result.json'),
          JSON.stringify({ completed: false, results }, null, 2),
        );
      await guest.close();
    }
    steps.push(
      'Fresh contexts measure Admin tile/viewer and public teaser/article/body at3840×2160 DPR1/2,390 and1440 in both themes. Bitmap dimensions and bytes are decoded from actual currentSrc; DPR2 shortfalls are reported against the finite3840 cap.',
    );
    const noHeroSlug = `quality-inline-${Date.now()}`;
    const noHero = await api<{ id: string }>(
      'post',
      'blog/posts',
      {
        status: 'draft',
        publishedAt: null,
        teaserMediaId: null,
        categoryIds: [],
        tagIds: [],
        translations: [
          {
            locale: FIRST_LOCALE,
            title: 'Inline quality without a hero',
            slug: noHeroSlug,
            excerpt: 'An article can contain a released inline image without a teaser.',
            bodyMarkdown: `## Inline image remains visible\n\n\`\`\`bx-image\n{"id":"${id}","align":"full"}\n\`\`\``,
            seoTitle: null,
            metaDescription: null,
            noindex: false,
            nofollow: false,
          },
        ],
      },
      201,
    );
    noTeaserPostId = noHero.id;
    noTeaserPlacement = await blog.place(
      noTeaserPostId,
      noHeroSlug,
      'Inline quality without a hero',
    );
    await api('post', `blog/posts/${noTeaserPostId}/publish`, {});
    for (const [width, scheme] of [
      [1440, 'light'],
      [390, 'dark'],
    ] as const) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        colorScheme: scheme,
      });
      await context.addCookies([{ name: 'bx_scheme', value: scheme, url: site }]);
      const article = await context.newPage();
      await gotoHydrated(article, `${listing}/${noHeroSlug}`);
      await expect(article.locator('main h1')).toHaveText('Inline quality without a hero');
      await expect(article.locator('bx-managed-page bx-blog-teaser')).toHaveCount(0);
      await expect(article.locator('bx-managed-page .image-placeholder')).toHaveCount(0);
      const inline = article.locator('bx-rich-text .bx-post-image img');
      await inline.scrollIntoViewIfNeeded();
      await expect(inline).toBeInViewport();
      const inlinePixels = await decoded(inline);
      const geometry = await inline.evaluate(image => {
        const rect = image.getBoundingClientRect();
        const style = getComputedStyle(image);
        return {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          opacity: style.opacity,
          visibility: style.visibility,
          display: style.display,
        };
      });
      results.push({ kind: 'public-no-hero', width, scheme, inline: inlinePixels, geometry });
      await capture(article, `public-body-without-hero-${width}-${scheme}`);
      await context.close();
    }
    await api('post', `blog/posts/${noTeaserPostId}/withdraw`, {});
    if (noTeaserPlacement) await removeContentPlacements(page, noTeaserPlacement);
    noTeaserPostId = undefined;
    steps.push(
      'A real published article with no teaser renders its loaded inline image without allocating an empty hero at1440light and390dark; the earlier released-teaser scenarios remain visible.',
    );
    const publicResponse = await page.request.get(new URL(asset.publicUrl ?? '', origin).href);
    const etag = publicResponse.headers()['etag'];
    await api('post', `blog/posts/${postId}/withdraw`, {});
    if (placement) await removeContentPlacements(page, placement);
    postId = undefined;
    const fresh = await api<MediaAsset>('get', `media/${id}`);
    await api('post', `media/${id}/release`, { version: fresh.version, released: false });
    for (const method of ['get', 'head'] as const) {
      const revoked = await browser.newContext();
      const response = await revoked.request[method](new URL(asset.publicUrl ?? '', origin).href, {
        headers: { Range: 'bytes=0-3', ...(etag ? { 'If-None-Match': etag } : {}) },
      });
      expect(response.status()).toBe(404);
      expect(response.headers()['cache-control']).toContain('no-store');
      await revoked.close();
    }
    steps.push(
      'Revoked public GET/HEAD with Range and the old validator fail closed; protected originals/previews remain unavailable to guests.',
    );
    expect(errors).toEqual([]);
    if (evidence)
      writeFileSync(
        join(evidence, 'result.json'),
        JSON.stringify(
          {
            sourceHead: process.env['QUALITY_SOURCE_HEAD'] ?? null,
            original: { width: 7680, height: 4320, bytes: original.length, sha256: originalHash },
            results,
            steps,
          },
          null,
          2,
        ),
      );
  } finally {
    blog.deleteAccount = account.email;
  }
});
