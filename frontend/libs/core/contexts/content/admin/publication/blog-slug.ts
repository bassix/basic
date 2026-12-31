/** A title suggestion stays within the translation slug's ASCII alphabet and length limit. */
export function blogSlug(title: string): string {
  const letters: Readonly<Record<string, string>> = {
    ß: 'ss',
    ł: 'l',
    ø: 'o',
    æ: 'ae',
    œ: 'oe',
  };
  return title
    .toLowerCase()
    .replace(/[ßłøæœ]/g, letter => letters[letter] ?? letter)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 160)
    .replace(/-$/g, '');
}
