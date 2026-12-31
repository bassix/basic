// The localized addresses of the starter's pages, read as text: legal-slugs.ts is TypeScript with imports of the
// workspace. A test that names an expected address takes it from here, never from the answer it checks (issue 3036).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../libs/core/i18n/src/legal-slugs.ts'),
  'utf8',
);
const table = text =>
  Object.fromEntries([...text.matchAll(/\b([a-z]{2}): '([^']+)'/g)].map(entry => entry.slice(1)));
const roots = name => {
  const found = new RegExp(`const ${name}: PageSlugs = \\{([^}]+)\\}`).exec(source);
  if (!found) throw new Error(`legal-slugs.ts has no table ${name}`);
  return table(found[1]);
};

/** The first segment of the customer area in each language, today and before. */
export const ACCOUNT_ROOTS = roots('ACCOUNT_ROOTS');
export const LEGACY_ACCOUNT_ROOTS = roots('LEGACY_ACCOUNT_ROOTS');

const pages = new Map(
  [...source.matchAll(/^ {2}(?:'([a-z/-]+)'|([a-z]+)): (accountTask\()?\{([^}]+)\}/gm)].map(
    ([, quoted, plain, task, slugs]) => [
      quoted ?? plain,
      Object.fromEntries(
        Object.entries(table(slugs)).map(([lang, slug]) => [
          lang,
          task ? `${ACCOUNT_ROOTS[lang]}/${slug}` : slug,
        ]),
      ),
    ],
  ),
);

/** The address of a page below the language, for example `kontakt/danke`. */
export function pageSlug(page, lang) {
  const slug = pages.get(page)?.[lang];
  if (!slug) throw new Error(`legal-slugs.ts has no address of "${page}" in ${lang}`);
  return slug;
}
