import AxeBuilder from '@axe-core/playwright';
import { type Page, expect } from '@playwright/test';

import type { ThemeId } from '../../libs/core/components/theme-toggle/theme';

import { siteAppearanceItem } from './browser';

// WCAG 2.2 AA is the target of the product; the tag list names every level up to it, as axe tags each rule with the
// level that introduced it. The best-practice rules (landmarks, headings, unique ids ...) are clean on the style guide
// and stay on, so the next pages start from the same bar.
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

/**
 * Timeout of one test that scans a style guide page with axe (#221). The scan takes about 7 s on an idle machine and
 * 25 to 50 s under heavy load. In the worst case measured in CI (four pipelines on one host) every test ran 3.5 times
 * slower, so 3.5 x 50 s = 175 s: 180 s holds it. It replaces `test.slow()`, whose 90 s did not hold. The e2e job now
 * runs one at a time with two workers, so the load stays far below that case and the timeout only bounds a hang.
 */
export const AXE_TEST_TIMEOUT_MS = 180_000;

export type Scheme = 'light' | 'dark';

/** A theme of the project; the ids come from the one list the app uses, so a build-out with fewer themes follows. */
export type Theme = ThemeId;

export interface AxeOptions {
  /** Selectors to scan alone instead of the whole page, for a fast check of one region (the style guide sidebar). */
  readonly include?: readonly string[];
  /** Selectors to leave out of the scan. Every entry needs a comment with the reason and the issue that tracks it. */
  readonly exclude?: readonly string[];
  /** Rule ids to switch off. Every entry needs a comment with the reason and the issue that tracks it. */
  readonly disableRules?: readonly string[];
}

const SCHEME_NAMES: Readonly<Record<Scheme, string>> = { light: 'Light', dark: 'Dark' };

/**
 * Puts the page into a scheme the way a visitor does: with the appearance menu in the page footer, which also writes
 * the `bx_scheme` cookie that the server reads on the next request. Returns when the clicked item is hidden,
 * `data-scheme` shows the scheme and no transition is left to run, so a colour measurement never sees a half-way value.
 */
export async function setScheme(page: Page, scheme: Scheme): Promise<void> {
  const item = await siteAppearanceItem(page, SCHEME_NAMES[scheme]);

  await item.click();
  await expect(item).not.toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-scheme', scheme);
  await settleTransitions(page);
}

/** Exercise a component under the visitor's system preference, including sites pinned to one scheme. */
export async function useSystemScheme(page: Page, preference: Scheme): Promise<Scheme> {
  const root = page.locator('html');
  const pin = await root.getAttribute('data-scheme-pinned');
  if (pin !== null && pin !== 'light' && pin !== 'dark') throw new Error('Invalid scheme pin');
  const expected = pin ?? preference;
  await page.emulateMedia({ colorScheme: preference });
  await expect(root).toHaveAttribute('data-scheme', expected);
  await settleTransitions(page);
  return expected;
}

/**
 * Puts the page into a colour theme with the appearance menu in the page footer, which also writes the `bx_theme`
 * cookie. Returns when the clicked item is hidden, `data-theme` shows the theme and no transition is left to run.
 */
export async function setTheme(page: Page, theme: Theme): Promise<void> {
  const item = await siteAppearanceItem(page, theme.charAt(0).toUpperCase() + theme.slice(1));

  await item.click();
  await expect(item).not.toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await settleTransitions(page);
}

async function settleTransitions(page: Page): Promise<void> {
  // only transitions: the style guide shows looping animations (spinner, skeleton) that never finish
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter(animation => animation instanceof CSSTransition)
        .map(animation => animation.finished),
    ),
  );
}

/** Runs axe on the current page and fails with a readable list when it finds a violation. */
export async function expectNoAxeViolations(
  page: Page,
  label: string,
  options: AxeOptions = {},
): Promise<void> {
  // Hydration and the lazily loaded translations must be done: while they are not, labels are still empty and axe
  // reports missing accessible names that are no defect (seen on the first, slow runs).
  await page.waitForLoadState('networkidle');

  let builder = new AxeBuilder({ page }).withTags(AXE_TAGS);

  for (const selector of options.include ?? []) {
    builder = builder.include(selector);
  }

  for (const selector of options.exclude ?? []) {
    builder = builder.exclude(selector);
  }

  if (options.disableRules?.length) {
    builder = builder.disableRules([...options.disableRules]);
  }

  const { violations } = await builder.analyze();
  const report = violations.map(violation => {
    const targets = violation.nodes.map(node => `    ${node.target.join(' >> ')}`).join('\n');

    return `${violation.id} (${violation.impact ?? 'n/a'}): ${violation.help}\n${targets}\n    ${violation.helpUrl}`;
  });

  expect(report.length, `axe violations on ${label}:\n${report.join('\n')}`).toBe(0);
}
