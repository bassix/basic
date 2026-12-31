import { type Locale } from './locales';

/** The reference belongs to the style guide, outside managed project content. */
export function formattingReferencePath(locale: Locale): string {
  return `/${locale}/styleguide/content-formatting`;
}
