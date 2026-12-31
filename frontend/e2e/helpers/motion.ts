import { expect, type Locator, type Page } from '@playwright/test';

import { gotoHydrated } from './browser';
import { settled } from './layout';
import { hasChangingMotion } from './motion-sampling';

/** Checks rendered scenes; call again after opening details or changing a slider view. */
export async function expectMotionContract(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator('bx-motion').first()).toBeAttached();
  const scenes = page.locator('bx-motion:visible');
  if ((await scenes.count()) === 0) return;
  const pageControls = page.locator('bx-motion-pause');
  if ((await pageControls.count()) > 0) await expect(pageControls).toHaveCount(1);
  for (const scene of await scenes.all()) {
    await scene.scrollIntoViewIfNeeded();
    await expect(scene).toHaveAttribute('data-motion-ready', 'true');
    await expect
      .poll(() =>
        scene.evaluate(
          element =>
            element
              .getAnimations({ subtree: true })
              .filter(animation => animation.playState === 'running').length,
        ),
      )
      .toBeGreaterThan(0);
    const control = await pauseControl(page, scene);
    await expect(control).toHaveAttribute('aria-pressed', 'false');
    expect(await scene.evaluate(hasChangingMotion)).toBe(true);
    const target = await control.boundingBox();
    const framed = (await control.locator('xpath=ancestor::bx-icon-button').count()) > 0;
    expect(target?.width).toBeGreaterThanOrEqual(framed ? 48 : 44);
    expect(target?.height).toBeGreaterThanOrEqual(framed ? 48 : 44);
    const content = await scene.locator('[data-motion-content]').boundingBox();
    if ((await scene.getAttribute('data-motion-control-mode')) === 'strip') {
      expect(content && target && content.y + content.height <= target.y).toBe(true);
    }
  }
  expect(
    await page.evaluate(
      () =>
        document.getAnimations().filter(animation => {
          if (animation.effect?.getTiming().iterations !== Infinity) return false;
          const target = (animation.effect as KeyframeEffect).target;
          return !(target instanceof Element) || !target.closest('bx-motion');
        }).length,
    ),
  ).toBe(0);

  const first = scenes.first();
  await first.scrollIntoViewIfNeeded();
  const button = await pauseControl(page, first);
  // The scene that carries the sign of the page, or the place the page gave it. Marked, because the sign goes later.
  await button.evaluate(element =>
    element.closest('bx-motion, bx-motion-pause')?.setAttribute('data-motion-carrier', ''),
  );
  const focusHost = page.locator('[data-motion-carrier]');
  // Tab reaches the pause control before any interactive content within its host.
  await focusHost.evaluate(element => {
    element.setAttribute('tabindex', '-1');
    (element as HTMLElement).focus();
  });
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  const paused = await page.evaluateHandle(() =>
    document
      .getAnimations()
      .filter(animation => {
        if (animation.effect?.getTiming().iterations !== Infinity) return false;
        const target = (animation.effect as KeyframeEffect | null)?.target;
        return target instanceof Element && target.closest('bx-motion');
      })
      .flatMap(animation => {
        const target = (animation.effect as KeyframeEffect).target;
        return target instanceof Element
          ? [
              {
                target,
                time: animation.currentTime,
                phase: animation.effect?.getComputedTiming().progress,
              },
            ]
          : [];
      }),
  );
  try {
    expect(await paused.evaluate(entries => entries.length)).toBeGreaterThan(0);
    await page.keyboard.press('Space');
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => runningScenes(page)).toBe(0);
    expect(
      await paused.evaluate(entries => {
        const preserved = entries.every(entry => {
          const animation = entry.target
            .getAnimations()
            .find(candidate => candidate.effect?.getTiming().iterations === Infinity);
          if (!animation) return false;
          const preserved =
            animation.playState === 'paused' && Number(animation.currentTime) >= Number(entry.time);
          entry.time = animation.currentTime;
          entry.phase = animation.effect?.getComputedTiming().progress;
          return preserved;
        });
        return preserved;
      }),
    ).toBe(true);
    await scenes.last().scrollIntoViewIfNeeded();
    await settled(page, { animationFrames: true });
    await expect.poll(() => runningScenes(page)).toBe(0);
    expect(
      await paused.evaluate(entries =>
        entries.every(({ target, time, phase }) => {
          const animation = target
            .getAnimations()
            .find(candidate => candidate.effect?.getTiming().iterations === Infinity);
          return (
            animation?.playState === 'paused' &&
            animation.currentTime === time &&
            animation.effect?.getComputedTiming().progress === phase
          );
        }),
      ),
    ).toBe(true);
  } finally {
    await paused.dispose();
  }
  await first.scrollIntoViewIfNeeded();
  await button.focus();
  await page.keyboard.press('Space');
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => runningScenes(page)).toBeGreaterThan(0);
  await expectOffscreenPause(page, first);

  await first.scrollIntoViewIfNeeded();
  await button.focus();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect
    .poll(() =>
      scenes.evaluateAll(
        elements => elements.flatMap(element => element.getAnimations({ subtree: true })).length,
      ),
    )
    .toBe(0);
  await expect(page.locator('[data-motion-control]')).toHaveCount(0);
  await expect(focusHost).toBeFocused();
  const content = await authoredText(page);
  const browser = page.context().browser();
  if (!browser) throw new Error('The motion no-JavaScript contract requires a browser context');
  const context = await browser.newContext({
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  });
  try {
    const staticPage = await context.newPage();
    await staticPage.goto(page.url());
    await expect(staticPage.locator('bx-motion')).toHaveCount(
      await page.locator('bx-motion').count(),
    );
    await expect(staticPage.locator('[data-motion-control]')).toHaveCount(0);
    expect(await authoredText(staticPage)).toEqual(content);
    expect(
      await staticPage.locator('bx-motion:visible [data-motion-content]').evaluateAll(contents =>
        contents.flatMap(content =>
          Array.from(content.querySelectorAll('*'))
            .filter(element => {
              if (!element.textContent?.trim() || element.closest('[aria-hidden="true"]'))
                return false;
              let current: Element | null = element;
              while (current && current !== content.parentElement) {
                const style = getComputedStyle(current);
                if (
                  style.display === 'none' ||
                  style.visibility === 'hidden' ||
                  Number(style.opacity) === 0
                )
                  return true;
                current = current.parentElement;
              }
              return false;
            })
            .map(element => element.textContent?.trim()),
        ),
      ),
    ).toEqual([]);
  } finally {
    await context.close();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
  await settled(page, { animationFrames: true });
  // Reload the document: a hash-only goto to the same URL has no navigation response.
  // Measure motion from the settled page, excluding the guide's text and carousel hydration shifts.
  const url = page.url();
  await page.goto('about:blank');
  await gotoHydrated(page, url);
  await settled(page, { animationFrames: true });
  await page.evaluate(() => {
    const entries: { value: number; sources: string[] }[] = [];
    new PerformanceObserver(list => {
      for (const entry of list.getEntries() as unknown as {
        value: number;
        sources: { node?: Node }[];
      }[])
        entries.push({
          value: entry.value,
          sources: entry.sources.map(source => source.node?.nodeName ?? '(unavailable)'),
        });
    }).observe({ type: 'layout-shift' });
    (window as unknown as { bxMotionShifts: typeof entries }).bxMotionShifts = entries;
  });
  for (const scene of await scenes.all()) {
    await scene.scrollIntoViewIfNeeded();
    await settled(page, { animationFrames: true });
  }
  await first.scrollIntoViewIfNeeded();
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await settled(page, { animationFrames: true });
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await settled(page, { animationFrames: true });
  const entries = await page.evaluate(
    () =>
      (window as unknown as { bxMotionShifts: { value: number; sources: string[] }[] })
        .bxMotionShifts,
  );
  const shifts = { entries, total: entries.reduce((sum, entry) => sum + entry.value, 0) };
  expect(shifts.total, JSON.stringify(shifts.entries)).toBe(0);
}

/** Add scroll room explicitly so this contract also works on a page with only one scene. */
async function expectOffscreenPause(page: Page, scene: Locator): Promise<void> {
  await page.evaluate(() => {
    const space = document.createElement('div');
    space.setAttribute('data-motion-scroll-space', '');
    space.style.height = `${window.innerHeight * 2}px`;
    document.body.append(space);
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
  });
  try {
    await expect
      .poll(() =>
        scene.evaluate(element => {
          const bounds = element.getBoundingClientRect();
          return bounds.bottom <= 0 || bounds.top >= innerHeight;
        }),
      )
      .toBe(true);
    await expect
      .poll(() =>
        scene.evaluate(element =>
          element
            .getAnimations({ subtree: true })
            .every(animation => animation.playState === 'paused'),
        ),
      )
      .toBe(true);
    expect(
      await scene.evaluate(element => element.getAnimations({ subtree: true }).length),
    ).toBeGreaterThan(0);
  } finally {
    await page.locator('[data-motion-scroll-space]').evaluate(element => element.remove());
  }
}

async function runningScenes(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      document.getAnimations().filter(animation => {
        const target = (animation.effect as KeyframeEffect | null)?.target;
        return (
          target instanceof Element &&
          target.closest('bx-motion') &&
          animation.playState === 'running'
        );
      }).length,
  );
}

async function authoredText(page: Page): Promise<string[]> {
  return page
    .locator('bx-motion [data-motion-content]')
    .evaluateAll(elements =>
      elements.map(element => (element.textContent ?? '').replace(/\s+/g, ' ').trim()),
    );
}

/** The control that pauses the scene: the one the page placed, the scene's own, or the sign another scene carries. */
async function pauseControl(page: Page, scene: Locator): Promise<Locator> {
  const placed = page.locator('bx-motion-pause [data-motion-control] button');
  if ((await placed.count()) > 0) return placed.first();
  const own = scene.locator('[data-motion-control] button');
  if ((await scene.getAttribute('data-motion-control-mode')) !== 'page') return own;
  // One sign for all scenes that ask for none of their own; it moves to the scene on the screen, so wait for it.
  await settled(page, { animationFrames: true });
  const shared = page.locator(
    'bx-motion[data-motion-control-mode="page"] [data-motion-control] button',
  );
  await expect(shared).toHaveCount(1);
  return shared;
}
