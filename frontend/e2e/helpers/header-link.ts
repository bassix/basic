import { type Locator, type Page } from '@playwright/test';

/**
 * The links of the header to one page, found by their target. A project may put the button of the header in the place
 * of the menu entry (`SITE_HEADER.cta` with `replacesEntry`), with its own label and a query of its own.
 */
export function headerLinks(page: Page, path: string): { entry: Locator; button: Locator } {
  const links = page
    .getByRole('banner')
    .getByRole('link')
    .and(page.locator(`a[href="${path}"], a[href^="${path}?"]`));

  return { entry: links.and(page.locator(':not(.cta)')), button: links.and(page.locator('.cta')) };
}

/** The way a visitor takes: the entry of the menu, or the button that replaces it. */
export async function headerLink(page: Page, path: string): Promise<Locator> {
  const { entry, button } = headerLinks(page, path);

  return (await entry.count()) > 0 ? entry : button;
}

/** Follows the header to the page and returns the address it leads to, which carries the query of the button. */
export async function followHeader(page: Page, path: string): Promise<string> {
  const link = await headerLink(page, path);
  const address = await link.getAttribute('href');
  if (!address) throw new Error(`The header does not lead to ${path}.`);
  await link.click();

  return address;
}
