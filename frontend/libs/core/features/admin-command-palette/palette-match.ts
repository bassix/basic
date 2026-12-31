import { type Locale } from '@basic/i18n';

function fold(value: string, locale: Locale): string {
  return value.toLocaleLowerCase(locale).normalize('NFD').replace(/\p{M}/gu, '');
}

export function paletteMatches(label: string, query: string, locale: Locale): boolean {
  const foldedQuery = fold(query, locale);
  return foldedQuery !== '' && fold(label, locale).includes(foldedQuery);
}
