import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const isRecord = value => typeof value === 'object' && value !== null && !Array.isArray(value);

// Match BundledTranslationLoader: project values override core recursively; arrays and scalars replace whole values.
function merge(base, override) {
  const result = { ...base };
  for (const [key, value] of Object.entries(override)) {
    result[key] = isRecord(result[key]) && isRecord(value) ? merge(result[key], value) : value;
  }
  return result;
}

/** Read an offered language's text as rendered by the public app, for SSR and E2E expectations. */
export function publicTranslation(locale, key, root) {
  const read = (path, file) => JSON.parse(readFileSync(join(root, path, locale, file), 'utf8'));
  const catalogue = merge(
    merge(
      read('libs/core/i18n', 'core.json'),
      key.startsWith('contact.page.') || key.startsWith('contact.summary.')
        ? { contact: read('libs/core/contexts/contact/i18n', 'contact.json') }
        : {},
    ),
    read('libs/project/i18n', 'pages.json'),
  );
  const value = key
    .split('.')
    .reduce((entry, segment) => (isRecord(entry) ? entry[segment] : undefined), catalogue);
  if (typeof value !== 'string') throw new Error(`Missing public translation: ${locale}/${key}`);
  return value;
}
