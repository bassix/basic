// Reads `SITE_HEADER.languageOrder` from the source of `libs/project/site.ts` for tools/ssr-locales.test.mjs. The
// object may hold nested options (`cta: { ... }`, `logoByLocale: { ... }`) before the key, so the object is walked with
// balanced braces, ignoring braces in strings and comments, and only its top level is searched.

/** The top level of the `SITE_HEADER` object (nested objects, strings and comments blanked), or null. */
function topLevel(source) {
  const start = /\bSITE_HEADER\b[^=;]*=\s*\{/.exec(source);

  if (!start) {
    return null;
  }
  let depth = 0;
  let top = '';

  for (let i = start.index + start[0].length - 1; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];

    if (char === '/' && (next === '/' || next === '*')) {
      const end = next === '/' ? source.indexOf('\n', i) : source.indexOf('*/', i + 2) + 1;

      i = end <= 0 ? source.length : end;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      let end = i + 1;

      while (end < source.length && source[end] !== char) {
        end += source[end] === '\\' ? 2 : 1;
      }
      top += depth === 1 ? source.slice(i, end + 1) : '';
      i = end;
      continue;
    }
    if (char === '{') {
      depth += 1;
    }
    if (depth === 1) {
      top += char;
    }
    if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return top;
      }
    }
  }

  return null;
}

/** The languages of `languageOrder` in `SITE_HEADER`, in order; empty when the option is not set. */
export function configuredLanguageOrder(source) {
  const list = /\blanguageOrder:\s*\[([^\]]*)\]/.exec(topLevel(source) ?? '')?.[1] ?? '';

  return [...list.matchAll(/'([a-z]{2})'/g)].map(([, lang]) => lang);
}
