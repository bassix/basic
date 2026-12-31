import { DARK_SCHEME_QUERY, type SchemeChoice } from '../theme-toggle/scheme';

/** Prepare only sanitized blog pictures in an inert document, before a live image can request an artwork. */
export function prepareSchemeMedia(
  html: string,
  document: Document,
  choice: SchemeChoice,
  dark: boolean,
): string {
  const inert = document.implementation.createHTMLDocument('');
  inert.body.innerHTML = html;
  for (const source of Array.from(inert.querySelectorAll('picture > source[media]'))) {
    if (source.getAttribute('media') !== DARK_SCHEME_QUERY) continue;
    const image = source.parentElement?.querySelector('img');
    const width = image?.getAttribute('width') ?? '';
    const height = image?.getAttribute('height') ?? '';
    if (!/^[1-9]\d{0,4}$/.test(width) || !/^[1-9]\d{0,4}$/.test(height)) continue;
    // These markers and the numeric ratio are added after sanitizing; source HTML cannot supply them.
    source.setAttribute('data-bx-scheme', 'dark');
    image?.classList.add('scheme-image');
    image?.style.setProperty('--bx-image-ratio', `${width} / ${height}`);
  }
  updateSchemeMedia(inert.body, choice, dark);
  return inert.body.innerHTML;
}

/** Change source selection in place, keeping the image, its light geometry and the rest of the decorated body. */
export function updateSchemeMedia(body: HTMLElement, choice: SchemeChoice, dark: boolean): void {
  for (const source of Array.from(body.querySelectorAll('source[data-bx-scheme="dark"]'))) {
    source.setAttribute(
      'media',
      choice === 'system' ? DARK_SCHEME_QUERY : dark ? 'all' : 'not all',
    );
    const picture = source.parentElement;
    const link = picture?.parentElement;
    if (
      link?.localName !== 'a' ||
      !link.parentElement?.classList.contains('bx-post-image-lightbox')
    )
      continue;
    const candidates = source.getAttribute('srcset')?.split(',');
    const selected = dark
      ? candidates?.at(-1)?.trim().split(/\s+/)[0]
      : picture?.querySelector('img')?.getAttribute('src');
    if (selected) link.setAttribute('href', selected);
  }
}
