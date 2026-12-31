import { expect } from '@playwright/test';

import { pageSegments } from '../../libs/core/i18n/src/legal-slugs';
import { gotoHydrated, test } from '../helpers/browser';
import { ENABLED_LOCALES, SITE_DEFAULT_LOCALE } from '../helpers/site-languages';

test('the configured languages control the shell choices and keep the hreflang set', async ({
  page,
}) => {
  const path = ['', SITE_DEFAULT_LOCALE, ...pageSegments('privacy', SITE_DEFAULT_LOCALE)].join('/');
  await gotoHydrated(page, path);
  const shell = page.getByRole('banner').or(page.getByRole('contentinfo'));
  const languages = [...ENABLED_LOCALES].sort();
  if (languages.length === 1) {
    await expect(shell.locator('bx-language-menu, bx-language-switch')).toHaveCount(0);
  } else {
    const offered = await shell
      .locator('a[hreflang]')
      .evaluateAll(anchors =>
        [...new Set(anchors.map(anchor => anchor.getAttribute('hreflang')))].sort(),
      );
    expect(offered).toEqual(languages);
  }
  const alternates = await page
    .locator('head link[rel="alternate"][hreflang]')
    .evaluateAll(links => links.map(link => link.getAttribute('hreflang')).sort());
  expect(alternates).toEqual([...languages, 'x-default'].sort());
  await expect(page.locator('head link[hreflang="x-default"]')).toHaveAttribute(
    'href',
    new URL(path, page.url()).href,
  );
});
