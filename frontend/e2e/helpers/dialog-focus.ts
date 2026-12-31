import { expect, type Locator, type Page } from '@playwright/test';

/** Native modal dialogs may visit browser chrome at a boundary, but never the page behind them. */
export async function crossDialogBoundary(
  page: Page,
  dialog: Locator,
  key: 'Tab' | 'Shift+Tab',
): Promise<void> {
  await page.keyboard.press(key);
  if ((await dialog.locator(':focus').count()) === 0) {
    await page.keyboard.press(key);
  }
  await expect(dialog.locator(':focus')).toHaveCount(1);
}
