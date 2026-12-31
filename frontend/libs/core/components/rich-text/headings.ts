import { cleanRichText } from './sanitize';

/**
 * The text of every second-level heading of a rich text, in the order `bx-rich-text` renders them (the same cleaning;
 * an empty string for a heading without text). It reads the string, not the page, so the server render knows them as
 * well: a section index can be part of the HTML document.
 */
export function richTextHeadings(html: string, document: Document): string[] {
  const inert = document.implementation.createHTMLDocument('');

  inert.body.innerHTML = cleanRichText(html, document);

  return Array.from(inert.body.querySelectorAll('h2'), heading =>
    (heading.textContent ?? '').trim(),
  );
}
