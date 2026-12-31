import { expect, type Locator, type Page } from '@playwright/test';

/** Below this width the fields of an admin list wait in a dialog behind one button (`md`, issue 2640). */
const MD = 768;

/**
 * Opens the filters where they wait in a dialog; from `md` up they stand in the bar and nothing happens. Says whether
 * it opened one. `list` narrows it down where two lists are on the page, such as a picker over the library.
 */
export async function openFilters(page: Page, list: Page | Locator = page): Promise<boolean> {
  if ((page.viewportSize()?.width ?? MD) >= MD) return false;
  const filters = list.locator('bx-list-filters');
  await filters.locator('.opener').getByRole('button').click();
  await expect(filters.getByRole('dialog')).toBeVisible();
  return true;
}

/** Chooses an option of one filter and leaves the list in view. */
export async function chooseFilter(
  page: Page,
  label: string,
  value: string,
  list: Page | Locator = page,
): Promise<void> {
  const filters = list.locator('bx-list-filters');
  const opened = await openFilters(page, list);
  await filters.getByLabel(label, { exact: true }).selectOption(value);
  if (!opened) return;
  await page.keyboard.press('Escape');
  await expect(filters.getByRole('dialog')).toBeHidden();
}
