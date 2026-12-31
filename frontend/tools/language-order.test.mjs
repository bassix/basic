import assert from 'node:assert/strict';
import { it } from 'node:test';

import { configuredLanguageOrder } from './language-order.mjs';

it('finds languageOrder after nested options of SITE_HEADER, ignoring braces in strings and a nested languageOrder', () => {
  const source = `
export const SITE_HEADER: HeaderOptions = {
  align: 'start',
  cta: { labelKey: 'shell.contact', path: 'contact', query: { topic: '}{' } },
  // a comment with } in it
  logoByLocale: { de: { light: 'a.svg', width: 10, height: 10 } },
  languageOrder: ['de', 'en', 'fr', 'it', 'nl'],
};
export const OTHER = { languageOrder: ['pl'] };`;

  assert.deepEqual(configuredLanguageOrder(source), ['de', 'en', 'fr', 'it', 'nl']);
  assert.deepEqual(
    configuredLanguageOrder('export const SITE_HEADER: HeaderOptions = { align: "start" };'),
    [],
  );
});
