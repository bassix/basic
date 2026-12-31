import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, type Locator } from '@playwright/test';

import {
  isKnownLocale,
  KNOWN_LOCALES,
  LANGUAGE_NAMES,
  type Locale,
} from '../../libs/core/i18n/src/locales';
import { test } from '../helpers/browser';
import { ROOT } from '../helpers/native';
import { qaAccount, signInQa } from '../helpers/qa-account';
import { createAdmin } from '../helpers/real-admin';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });

async function expectChapter(article: Locator, locale: Locale, chapter: string): Promise<void> {
  const file = join(ROOT, 'docs/handbook', locale === 'en' ? '' : locale, chapter + '.md');
  const title = /^# (.+)$/m.exec(readFileSync(file, 'utf8'))?.[1]?.trim();
  if (!title) throw new Error('Missing handbook heading in ' + file);

  const heading = article.locator(':scope > h2');
  await expect(heading).toHaveText(title);
  await expect(heading).toBeVisible();
  await expect(article).toHaveAttribute('lang', locale);
  // Both missing and outdated translations add a localized notice before the rich text.
  await expect(article.locator(':scope > p[lang]')).toHaveCount(0);
}

test('Help follows the admin language through the handbook and linked chapters', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await signInQa(page, process.env['QA_ACCOUNTS_FILE'] ? qaAccount() : createAdmin('help'));

  const menu = page.locator('bx-menu-button.user');
  const article = page.locator('bx-admin-help article');
  const html = page.locator('html');
  // Finish in the initial language so every iteration makes a real switch.
  const initial = await html.getAttribute('lang');
  if (!initial || !isKnownLocale(initial)) throw new Error('Unknown admin language');
  const locales = KNOWN_LOCALES.filter(locale => locale !== initial);
  for (const locale of [...locales, initial]) {
    await test.step(locale, async () => {
      await menu.locator(':scope > button.trigger').click();
      await menu.locator('bx-admin-language-menu button.trigger').click();
      await page.getByRole('menuitemradio', { name: LANGUAGE_NAMES[locale], exact: true }).click();
      await expect(html).toHaveAttribute('lang', locale);

      await page.locator('button.help-button').click();
      await expectChapter(article, locale, 'README');
      for (const chapter of ['website', 'accounts']) {
        await article.locator(`a[href="/admin/help/${chapter}"]`).click();
        await expectChapter(article, locale, chapter);
      }
    });
  }
});
