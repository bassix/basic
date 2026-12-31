import { type Page } from '@playwright/test';

import { gotoHydrated } from './browser';
import { settled, watchRequests } from './layout';

interface ShiftRect {
  readonly y: number;
  readonly height: number;
}

interface ShiftSource {
  readonly node: string;
  readonly previousRect: ShiftRect;
  readonly currentRect: ShiftRect;
}

interface ShiftEntry {
  readonly startTime: number;
  readonly value: number;
  readonly sources: readonly ShiftSource[];
}

export interface LayoutShiftResult {
  readonly total: number;
  readonly entries: readonly ShiftEntry[];
}

interface LayoutShiftEntry extends PerformanceEntry {
  readonly value: number;
  readonly sources: readonly {
    readonly node?: Node | null;
    readonly previousRect: DOMRectReadOnly;
    readonly currentRect: DOMRectReadOnly;
  }[];
}

interface MeasurementWindow extends Window {
  bxLayoutShifts: { finish(): LayoutShiftResult };
}

/** Delay actual font/image responses, including extensionless media URLs; page routing also disables the HTTP cache. */
export async function delayLayoutAssets(page: Page): Promise<void> {
  await page.route('**/*', async route => {
    if (!['font', 'image'].includes(route.request().resourceType())) {
      await route.fallback();
      return;
    }
    const response = await route.fetch();
    await new Promise(resolve => setTimeout(resolve, 400));
    await route.fulfill({ response });
  });
}

/** The full-load measurement of a build-out includes shifts after input and while scrolling. */
export async function measureLayoutShift(page: Page, path: string): Promise<LayoutShiftResult> {
  await page.addInitScript(() => {
    if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) {
      throw new Error('Layout shift measurement requires the Layout Instability API.');
    }
    const entries: ShiftEntry[] = [];
    const collect = (records: PerformanceEntry[]): void => {
      for (const record of records) {
        const shift = record as LayoutShiftEntry;
        entries.push({
          startTime: shift.startTime,
          value: shift.value,
          sources: shift.sources.map(source => ({
            node:
              source.node instanceof Element
                ? source.node.localName +
                  [...source.node.classList]
                    .slice(0, 3)
                    .map(c => `.${c}`)
                    .join('')
                : (source.node?.nodeName ?? '(unavailable)'),
            previousRect: { y: source.previousRect.y, height: source.previousRect.height },
            currentRect: { y: source.currentRect.y, height: source.currentRect.height },
          })),
        });
      }
    };
    const observer = new PerformanceObserver(list => collect(list.getEntries()));
    observer.observe({ type: 'layout-shift', buffered: true });
    (window as unknown as MeasurementWindow).bxLayoutShifts = {
      finish: (): LayoutShiftResult => {
        collect(observer.takeRecords());
        observer.disconnect();
        return { total: entries.reduce((total, entry) => total + entry.value, 0), entries };
      },
    };
  });
  watchRequests(page);
  const response = await gotoHydrated(page, path);
  if (response?.status() !== 200) throw new Error(`${path} did not load: ${response?.status()}`);
  await settled(page, { animationFrames: true });
  await page.evaluate(async () => {
    const visibleImages = async (): Promise<void> => {
      await Promise.all(
        [...document.images]
          .filter(image => {
            const box = image.getBoundingClientRect();
            return box.bottom > 0 && box.top < window.innerHeight;
          })
          .map(image => image.decode()),
      );
    };
    await visibleImages();
    while (window.scrollY + window.innerHeight < document.documentElement.scrollHeight) {
      window.scrollTo({ top: window.scrollY + 500, behavior: 'instant' });
      await new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      // Lazy media must finish in its viewport; request watching in settled() covers API calls only.
      await visibleImages();
    }
  });
  await settled(page, { animationFrames: true });
  return page.evaluate(() => (window as unknown as MeasurementWindow).bxLayoutShifts.finish());
}

export function formatLayoutShift(result: LayoutShiftResult, threshold: number): string {
  return [
    `CLS ${result.total.toFixed(5)} must be below ${threshold}`,
    ...result.entries.map(entry =>
      [
        `${entry.startTime.toFixed(1)} ms: ${entry.value.toFixed(5)}`,
        ...entry.sources.map(
          source =>
            `  ${source.node}: y ${source.previousRect.y} -> ${source.currentRect.y}, ` +
            `height ${source.previousRect.height} -> ${source.currentRect.height}`,
        ),
      ].join('\n'),
    ),
  ].join('\n');
}
