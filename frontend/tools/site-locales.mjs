const COMMENT = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;

/** Returns the comment-free declaration of `SITE_LOCALES`, rejecting expressions that literal parsing would misread. */
function localeStatement(source) {
  const start = /\bSITE_LOCALES[^=]*=/.exec(source);
  if (!start) return '';
  const rest = source.slice(start.index + start[0].length);
  const statement = rest.slice(0, rest.includes(';') ? rest.indexOf(';') : rest.length);
  if (/\.\.\./.test(statement.replace(COMMENT, ''))) {
    throw new Error(
      'SITE_LOCALES must be a plain list of language codes: a spread (...) cannot be read here',
    );
  }
  if ((statement.match(COMMENT) ?? []).some(comment => /[[\]]/.test(comment))) {
    throw new Error(
      'SITE_LOCALES must be a plain list of language codes: a bracket inside a comment of the list cannot be read here',
    );
  }
  return statement.replace(COMMENT, '');
}

/** Reads the documented literal locale configuration without importing Angular or executing project code. */
export function siteLocales(source) {
  const list = /^\s*\[([^\]]*)\]/.exec(localeStatement(source))?.[1] ?? '';
  const locales = [...list.matchAll(/['"]([a-z]{2})['"]/g)].map(([, locale]) => locale);
  const defaultLocale = /\bSITE_DEFAULT_LOCALE[^=]*=\s*['"]([a-z]{2})['"]/.exec(source)?.[1];
  if (!defaultLocale || !locales.length || !locales.includes(defaultLocale)) {
    throw new Error('site.ts must offer languages and a default among them');
  }
  return { locales, defaultLocale };
}
