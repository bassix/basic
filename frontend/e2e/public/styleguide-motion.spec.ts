import { expect } from '@playwright/test';

import { gotoHydrated } from '../helpers/browser';
import { settled } from '../helpers/layout';
import { expectMotionContract } from '../helpers/motion';
import { hasChangingMotion } from '../helpers/motion-sampling';
import { drainGuideRoutes, test } from '../helpers/styleguide';

test.afterEach(drainGuideRoutes);

test('a scene with a control strip keeps its first-paint dimensions through startup without a page control', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await gotoHydrated(page, '/en/styleguide/components/media#motion');
  await settled(page, { animationFrames: true });
  await page.evaluate(() => {
    // Hold each newly mounted scene at its authored first paint, before playback is available.
    let start = (): void => undefined;
    const ready = new Promise<FontFaceSet>(resolve => {
      start = () => resolve(document.fonts);
    });
    Object.defineProperty(document.fonts, 'ready', { configurable: true, value: ready });
    Object.assign(window, { bxStartMotion: start });
  });
  await page.locator('#motion [role="tab"]').nth(4).click();
  const scene = page.locator('[data-motion-example="stagger"] bx-motion').first();
  await scene.scrollIntoViewIfNeeded();
  await expect(page.locator('bx-motion-pause')).toHaveCount(0);
  await expect(scene).toHaveAttribute('data-motion-control-mode', 'strip');
  await expect(scene).toHaveAttribute('data-motion-ready', 'false');
  await expect(scene).toHaveCSS('padding-bottom', '48px');
  const before = await scene.boundingBox();
  const shifts = await page.evaluateHandle(async () => {
    await new Promise<void>(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    const entries: { value: number; sources: string[] }[] = [];
    const collect = (records: PerformanceEntry[]): void => {
      for (const entry of records as unknown as { value: number; sources: { node?: Node }[] }[]) {
        entries.push({
          value: entry.value,
          sources: entry.sources.map(source => source.node?.nodeName ?? '(unavailable)'),
        });
      }
    };
    const observer = new PerformanceObserver(list => collect(list.getEntries()));
    observer.observe({ type: 'layout-shift' });
    (window as unknown as { bxStartMotion(): void }).bxStartMotion();
    return {
      finish: () => {
        collect(observer.takeRecords());
        observer.disconnect();
        return entries;
      },
    };
  });
  await expect(scene).toHaveAttribute('data-motion-ready', 'true');
  await expect(scene.locator('[data-motion-control] button')).toBeVisible();
  await settled(page, { animationFrames: true });
  expect(await scene.boundingBox()).toEqual(before);
  const entries = await shifts.evaluate(measurement => measurement.finish());
  expect(entries, JSON.stringify(entries)).toEqual([]);
  await shifts.dispose();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(scene).toHaveCSS('padding-bottom', '0px');
});

test('a running ticker resumes after its part is hidden and revealed', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await gotoHydrated(page, '/en/styleguide/components/media#motion');
  const part = page.locator('bx-motion [bxMotionPart="ticker"]').first();
  await part.scrollIntoViewIfNeeded();
  await expect
    .poll(() => part.evaluate(element => element.getAnimations()[0]?.playState))
    .toBe('running');
  await part.evaluate(element => {
    (element as HTMLElement).style.display = 'none';
  });
  await expect
    .poll(() => part.evaluate(element => element.getAnimations()[0]?.playState))
    .toBe('paused');
  const time = await part.evaluate(element => Number(element.getAnimations()[0]?.currentTime));
  await part.evaluate(element => {
    (element as HTMLElement).style.removeProperty('display');
  });
  await expect
    .poll(() => part.evaluate(element => element.getAnimations()[0]?.playState))
    .toBe('running');
  await expect
    .poll(() => part.evaluate(element => Number(element.getAnimations()[0]?.currentTime)))
    .toBeGreaterThan(time);
});

test('motion contract rejects a page without attached scenes', { tag: '@starter-demo' }, async ({
  page,
}) => {
  await gotoHydrated(page, '/en/styleguide/components/media#motion');
  await page.locator('bx-motion').evaluateAll(scenes => scenes.forEach(scene => scene.remove()));
  await expect(expectMotionContract(page)).rejects.toThrow(/toBeAttached/);
});

for (const { shape, delay } of [
  { shape: 'wave', delay: -6000 },
  { shape: 'ramp', delay: -6000 },
  { shape: 'wave', delay: 9000 },
]) {
  test(`motion contract detects a short ${shape} pulse with delay ${delay} ms`, {
    tag: '@starter-demo',
  }, async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await gotoHydrated(page, '/en/styleguide/components/media#motion');
    const part = page.locator('bx-motion [bxMotionPart="pulse"]').first();
    await part.scrollIntoViewIfNeeded();
    await expect.poll(() => part.evaluate(element => element.getAnimations().length)).toBe(1);
    await part.evaluate(
      (element, { shape, delay }) => {
        const effect = element.getAnimations()[0]?.effect as KeyframeEffect;
        const share = 0.1;
        effect.setKeyframes(
          shape === 'ramp'
            ? [
                { opacity: 1, offset: 0 },
                { opacity: 0.5, offset: share },
                { opacity: 0.5, offset: 1 },
              ]
            : [
                { opacity: 1, offset: 0 },
                { opacity: 0.5, offset: share / 2 },
                { opacity: 1, offset: share },
                { opacity: 1, offset: 1 },
              ],
        );
        effect.updateTiming({ duration: 9000, delay });
      },
      { shape, delay },
    );
    await expectMotionContract(page);
  });
}

test('motion sampler rejects constant animated opacity after a positive stagger delay', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await gotoHydrated(page, '/en/styleguide/components/media#motion');
  const part = page.locator('bx-motion [bxMotionPart="pulse"]').first();
  await part.scrollIntoViewIfNeeded();
  await expect.poll(() => part.evaluate(element => element.getAnimations().length)).toBe(1);
  await part.evaluate(element => {
    const effect = element.getAnimations()[0]?.effect as KeyframeEffect;
    effect.setKeyframes([{ opacity: 0.5 }, { opacity: 0.5 }]);
    effect.updateTiming({ duration: 9000, delay: 6000 });
  });
  expect(await part.evaluate(hasChangingMotion)).toBe(false);
});

test('revealing a part remeasures its origin and preserves its paused phase', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await gotoHydrated(page, '/en/styleguide/components/media#motion');
  const scene = page.locator('bx-motion').first();
  await scene.scrollIntoViewIfNeeded();
  await expect(scene).toHaveAttribute('data-motion-ready', 'true');
  const control = page.locator(
    'bx-motion[data-motion-control-mode="page"] [data-motion-control] button',
  );
  await control.click();
  await expect(control).toHaveAttribute('aria-pressed', 'true');
  const part = scene.locator('[bxMotionPart="rotate"]');
  const time = await part.evaluate(element => {
    const time = element.getAnimations()[0]?.currentTime;
    (element as SVGElement).style.display = 'none';
    return time;
  });
  await expect(part).not.toBeVisible();
  const expected = await part.evaluate(element => {
    for (const circle of element.querySelectorAll('circle')) circle.setAttribute('cx', '70');
    (element as SVGElement).style.removeProperty('display');
    const box = (element as SVGGraphicsElement).getBBox();
    return `translate(${box.x + box.width / 2}px, ${box.y + box.height / 2}px)`;
  });
  await expect(part).toBeVisible();
  await expect
    .poll(() =>
      part.evaluate(element => {
        const animation = element.getAnimations()[0];
        return {
          transform: (animation?.effect as KeyframeEffect | null)?.getKeyframes()[0]?.['transform'],
          state: animation?.playState,
          time: animation?.currentTime,
        };
      }),
    )
    .toEqual({ transform: expect.stringContaining(expected), state: 'paused', time });
});

test('motion contract skips closed details and hidden views, then checks shown scenes', {
  tag: '@starter-demo',
}, async ({ page }) => {
  test.setTimeout(120_000);
  await gotoHydrated(page, '/en/styleguide/components/media#motion');
  await page.locator('bx-motion').evaluateAll(scenes => {
    for (const scene of scenes) {
      const details = document.createElement('details');
      details.setAttribute('data-motion-details', '');
      scene.before(details);
      details.append(scene);
    }
  });
  await expect(page.locator('bx-motion:visible')).toHaveCount(0);
  await expectMotionContract(page);
  await page.locator('[data-motion-details]').evaluateAll(details => {
    for (const element of details) {
      element.setAttribute('open', '');
      element.setAttribute('hidden', '');
    }
  });
  await expect(page.locator('bx-motion:visible')).toHaveCount(0);
  await expectMotionContract(page);
  await page.locator('[data-motion-details]').evaluateAll(details => {
    for (const element of details) element.removeAttribute('hidden');
  });
  await expect(page.locator('bx-motion:visible').first()).toBeVisible();
  await expectMotionContract(page);
});

for (const width of [390, 1280]) {
  test(`the pause sign goes to the next scene once its place is behind the header at ${width}px`, {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await gotoHydrated(page, '/en/styleguide/components/media#motion');
    const first = page.locator('bx-motion[data-motion-control-mode="page"]').first();
    // At the lower end of the screen, so that no later scene has its place in sight and keeps the sign.
    await first.evaluate(scene => scene.scrollIntoView({ block: 'end', behavior: 'instant' }));
    await expect(first.locator('[data-motion-control]')).toHaveCount(1);
    // The scene is still on the screen, but its lower end stands behind the header.
    await first.evaluate(scene => {
      const header = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
      scrollBy({ top: scene.getBoundingClientRect().bottom - header + 8, behavior: 'instant' });
    });
    await expect(first.locator('[data-motion-control]')).toHaveCount(0);
    const sign = page.locator('bx-motion [data-motion-control] button');
    await expect(sign).toHaveCount(1);
    const uncovered = (button: Element): boolean => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    };
    await expect.poll(() => sign.evaluate(uncovered)).toBe(true);
    await sign.click();
    await expect(sign).toHaveAttribute('aria-pressed', 'true');
  });
}

for (const width of [390, 1024, 1440]) {
  test(`motion preserves its contract and layout at ${width}px`, { tag: '@starter-demo' }, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    await gotoHydrated(page, '/en/styleguide/components/media#motion');
    await expectMotionContract(page);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`motion options keep usable controls and no reduced-motion strips in ${colorScheme}`, {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'no-preference' });
    await gotoHydrated(page, '/en/styleguide/components/media#motion');
    const pageExample = page.locator('[data-motion-example="page"]');
    await expect(pageExample.locator('bx-motion[data-motion-control-mode="page"]')).toHaveCount(2);
    await pageExample.locator('bx-motion').first().scrollIntoViewIfNeeded();
    // One quiet sign for all scenes of the page.
    await expect(page.locator('[data-motion-control]')).toHaveCount(1);
    const sign = pageExample.locator('[data-motion-control] button');
    await expect(sign).toBeVisible();
    await expect(sign).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    expect(await sign.boundingBox()).toMatchObject({ width: 44, height: 44 });
    const tabs = page.locator('#motion [role="tab"]');
    await tabs.nth(1).click();
    const placed = page.locator('[data-motion-example="placed"]');
    await placed.locator('bx-motion').first().scrollIntoViewIfNeeded();
    await expect(placed.locator('bx-motion-pause [data-motion-control] button')).toBeVisible();
    await expect(page.locator('bx-motion [data-motion-control]')).toHaveCount(0);
    for (const [index, option] of ['overlay', 'backdrop', 'stagger'].entries()) {
      await tabs.nth(index + 2).click();
      const example = page.locator(`[data-motion-example="${option}"]`);
      const scene = example.locator('bx-motion').first();
      await scene.scrollIntoViewIfNeeded();
      await expect(scene).toHaveAttribute('data-motion-ready', 'true');
      await expect(page.locator('bx-motion-pause')).toHaveCount(0);
      const button = scene.locator('[data-motion-control] button');
      await expect(button).toBeVisible();
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
      if (option === 'backdrop') {
        await expect(scene).toHaveCSS('pointer-events', 'none');
        await expect(button).toHaveCSS('pointer-events', 'auto');
      }
      if (option === 'stagger') {
        await expect(scene.locator('[bxMotionPart="pulse"]')).toHaveCount(4);
      } else {
        await scene.locator('[data-motion-content]').evaluate(content => {
          (content as HTMLElement).style.display = 'none';
        });
        await expect
          .poll(async () => (await scene.boundingBox())?.height)
          .toBeGreaterThanOrEqual(48);
        const box = await scene.boundingBox();
        const control = await button.boundingBox();
        expect(
          box && control && control.y >= box.y && control.y + control.height <= box.y + box.height,
        ).toBe(true);
        await scene.locator('[data-motion-content]').evaluate(content => {
          (content as HTMLElement).style.removeProperty('display');
        });
      }
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect(page.locator('[data-motion-control]')).toHaveCount(0);
      const strips = page.locator('#motion .control-strip');
      await expect(strips).not.toHaveCount(0);
      for (const strip of await strips.all()) {
        await expect(strip).toHaveCSS('padding-bottom', '0px');
      }
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await expect(button).toBeVisible();
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'false');
    }
  });
}

for (const locale of ['de', 'pl', 'fr', 'es', 'nl', 'it']) {
  test(`${locale} has complete still text and a translated pause control`, {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await gotoHydrated(page, `/${locale}/styleguide/components/media#motion`);
    const scene = page.locator('bx-motion').first();
    await scene.scrollIntoViewIfNeeded();
    const control = page.locator('[data-motion-control] button');
    await expect(page.locator('bx-motion-pause')).toHaveCount(0);
    await expect(control).toHaveCount(1);
    await expect(control).toHaveAttribute('aria-label', /.+/);
    await expect(control).not.toHaveAttribute('aria-label', 'Pause animations');
    await expect(page.locator('#motion')).not.toContainText('styleguide.motionScenes.');
  });
}
