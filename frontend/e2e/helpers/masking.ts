/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect } from '@playwright/test';

import { maskedParts } from '../../libs/core/testing/contact-mask';

// The masking promise of the website (R-95-03, R-95-05a): the contact values of the operator travel encoded and appear
// only after the browser has decoded them. These checks look at the HTTP document, as a scraper without JavaScript
// gets it. Not the whole document is scanned for phone numbers: inline CSS, ids and SVG paths hold digit runs that
// look like phone numbers. The places where a value could leak are scanned instead.
export const LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as const;
export const EMAIL = /[\w.+-]+@[\w-]+\.\w+/;
/** The `main` landmark of a document as text, without markup and without the update date. */
export function mainText(html: string): string {
  return (/<main[\s\S]*?<\/main>/.exec(html)?.[0] ?? '')
    .replace(/<time[\s\S]*?<\/time>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
}

/** No address, phone number, mailto, tel or WhatsApp link in the footer, transfer state and meta tags. */
export function expectMasked(html: string): void {
  const footer = /<bx-public-footer[\s\S]*?<\/bx-public-footer>/.exec(html)?.[0] ?? '';
  expect(footer).toMatch(/bx-operator-block/);
  for (const part of maskedParts(html)) {
    expect(part).toEqual({
      name: part.name,
      email: undefined,
      phone: undefined,
      scheme: undefined,
    });
  }
}

/** The note for visitors without JavaScript, in the language of the page, sits in the footer's server HTML. */
export function expectNoscriptNote(html: string, locale: string): void {
  const note = (
    JSON.parse(
      readFileSync(
        join(__dirname, '..', '..', 'libs', 'core', 'i18n', locale, 'core.json'),
        'utf8',
      ),
    ) as { contact: { noscript: string } }
  ).contact.noscript;

  expect(html).toMatch(/<noscript>/);
  expect(html).toContain(note);
}
