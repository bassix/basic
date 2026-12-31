import { expect, type Locator, type Page } from '@playwright/test';

import { type Locale } from '../../libs/core/i18n/src/locales';

import { adminText } from './admin-text';
import { settled } from './layout';

/** The bulk bar of a list; it exists while entries are selected (`bx-list-toolbar`, issue 2614). */
export function bulkBar(scope: Page | Locator): Locator {
  return scope.locator('bx-list-toolbar .bulk');
}

/** How many entries are selected, as the screen reader hears it, also while there are none. */
export function bulkCount(scope: Page | Locator): Locator {
  return scope.locator('bx-list-toolbar .announcement');
}

/** The number of selected entries is in sight in the bar and said to a screen reader; without one there is no bar. */
export async function expectSelected(scope: Page | Locator, count: number): Promise<void> {
  const number = new RegExp(`(?<!\\d)${String(count)}(?!\\d)`);
  await expect(bulkCount(scope)).toHaveText(number);
  if (count === 0) {
    await expect(bulkBar(scope)).toHaveCount(0);
    return;
  }
  const shown = bulkBar(scope).locator('.count');
  await expect(shown).toBeVisible();
  await expect(shown).toHaveText((await bulkCount(scope).textContent()) ?? '');
}

/** "Select all on this page": in the head of a table, above the cards of a phone or of a list without a table. */
export function selectPage(scope: Page | Locator): Locator {
  return scope.getByRole('checkbox', {
    name: adminText('admin.selection.selectPage'),
    exact: true,
  });
}

/** Runs an action from the bar, or from its menu "More" when the page has no room for its button. */
export async function bulkAction(scope: Page | Locator, name: string): Promise<void> {
  const bar = bulkBar(scope);
  const more = bar.getByRole('button', { name: adminText('admin.selection.more'), exact: true });
  const button = bar.getByRole('button', { name, exact: true });

  await button.or(more).first().waitFor();
  if (await button.isVisible()) {
    await button.click();
    return;
  }
  await more.click();
  await bar.getByRole('menuitem', { name, exact: true }).click();
}

/**
 * The names of the actions a person can reach: the buttons in sight, then the entries of the opened menu "More". The
 * buttons without room stay in the page for the measuring, so counting elements says nothing about them.
 */
export async function reachableActions(scope: Page | Locator): Promise<string[]> {
  const page = 'page' in scope ? scope.page() : scope;
  const bar = bulkBar(scope);
  await expect(bar).toBeVisible();
  await settled(page, { animationFrames: true });
  const names = async (items: Locator): Promise<string[]> =>
    (await items.filter({ visible: true }).allInnerTexts()).map(name => name.trim());
  const buttons = await names(bar.locator('.action button'));
  const more = bar.getByRole('button', { name: adminText('admin.selection.more'), exact: true });
  if (!(await more.isVisible())) return buttons;
  await more.click();
  const entries = bar.getByRole('menuitem');
  await expect(entries.first()).toBeVisible();
  const hidden = await names(entries);
  await page.keyboard.press('Escape');
  await expect(entries.first()).toBeHidden();
  return [...buttons, ...hidden];
}

/** One way to look at a list: the language of the page, the width of the window and text of twice the size. */
interface View {
  readonly locale: Locale;
  readonly width: number;
  readonly largeText?: true;
}

/** Every full run looks at every list like this (issue 2614, "How the position is proven"). */
const EVERY_LIST: readonly View[] = [
  { locale: 'de', width: 390 },
  { locale: 'de', width: 1440 },
];

/** For the lists with the longest words and the most filters: contact requests, posts and the outbox. */
export const LONGEST_WORDS: readonly View[] = [
  ...EVERY_LIST,
  { locale: 'pl', width: 1024 },
  { locale: 'pl', width: 390, largeText: true },
];

async function look(
  page: Page,
  address: string,
  { locale, width, largeText }: View,
): Promise<void> {
  const url = new URL(address);
  url.searchParams.set('lang', locale);
  await page.setViewportSize({ width, height: page.viewportSize()?.height ?? 900 });
  await page.goto(url.href);
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  if (!largeText) return;
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('html{font-size:200% !important}');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
  await expect(page.locator('html')).toHaveCSS('font-size', '32px');
}

/**
 * The first entry of a list stays exactly where it is while none, one or all entries of the page are selected and while
 * the list loads again (issue 2614). The page must have a list with two entries or more: an empty one, or one where a
 * single entry already is the whole page, is a failure, not a pass.
 */
export async function expectEntriesStay(
  page: Page,
  label: string,
  {
    views = EVERY_LIST,
    refresh,
  }: {
    readonly views?: readonly View[];
    /** Text key of the button that loads the list again. The bar covers it from `sm`; a phone keeps it in sight. */
    readonly refresh?: string;
  } = {},
): Promise<void> {
  const address = page.url();
  const all = page.locator(
    'main :is(input[data-select-all], [data-select-all] input):visible:enabled',
  );
  for (const view of views) {
    const { locale, width } = view;
    const place = `${label} at ${String(width)} px, ${locale}${view.largeText ? ', 200 % text' : ''}`;
    await look(page, address, view);
    await expect(all.first(), `${place}: there are entries to select`).toBeVisible();
    // A table turns into cards only after it has measured its new width.
    await settled(page, { animationFrames: true, loadingStates: true });
    // The entries follow the control that selects the page, so the next check box belongs to the first one.
    const entries = page
      .locator('main input[type=checkbox]:visible:enabled')
      .and(page.locator('main [data-select-all] ~ * input, main tbody input, main .cards input'));
    const first = entries.first();
    const total = await entries.count();
    expect(total, `${place}: one entry is not the whole page`).toBeGreaterThan(1);
    const top = (): Promise<number> =>
      first.evaluate(box => box.getBoundingClientRect().top + window.scrollY);
    const rest = await top();
    const steps: [string, number, () => Promise<void>][] = [
      ['one entry', 1, () => first.click()],
      ['the page', total, () => all.first().click()],
      ['nothing again', 0, () => bulkBar(page).locator('.clear button').click()],
    ];
    for (const [step, selected, act] of steps) {
      await act();
      await expectSelected(page, selected);
      await expect(all.first(), `${place}: ${step}`).toBeChecked(
        selected === 1 ? { indeterminate: true } : { checked: selected === total },
      );
      expect(await top(), `${place}: ${step} selected`).toBe(rest);
    }
    await expect(all.first()).toBeFocused();
    if (refresh === undefined) continue;
    const phone = width < 640;
    if (phone) await first.click();
    await expect(bulkBar(page)).toHaveCount(phone ? 1 : 0);
    const selected = (await bulkCount(page).textContent()) ?? '';
    await page.getByRole('button', { name: adminText(refresh, {}, locale), exact: true }).click();
    expect(await top(), `${place}: while it loads again`).toBe(rest);
    await settled(page, { loadingStates: true });
    expect(await top(), `${place}: after it has loaded again`).toBe(rest);
    await expect(bulkCount(page)).toHaveText(selected);
    if (phone) await bulkBar(page).locator('.clear button').click();
  }
}
