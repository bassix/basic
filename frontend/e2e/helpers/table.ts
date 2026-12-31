import { type Locator, expect } from '@playwright/test';

/** Waits for the responsive list to finish switching from cards to its table. */
export async function waitForTable(list: Locator): Promise<Locator> {
  const table = list.getByRole('table');

  await expect(table).toBeVisible();

  return table;
}
