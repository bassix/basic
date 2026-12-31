import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The text the style guide shows in a language (libs/core/i18n/<language>/styleguide.json), so that a journey on the
// style guide's pages asserts the text of the language it opened and not an English literal (issue 2156).
// `{{name}}` placeholders are filled from `values`.
export function styleguideText(
  locale: string,
  key: string,
  values: Record<string, string | number> = {},
): string {
  return catalogueText(locale, 'styleguide', key, values);
}

// The same for another catalogue of the core texts (`core` for the components, e.g. the pagination and the rate limit).
export function catalogueText(
  locale: string,
  catalogue: string,
  key: string,
  values: Record<string, string | number> = {},
): string {
  const file = join(__dirname, '../../libs/core/i18n', locale, `${catalogue}.json`);
  let node: unknown = JSON.parse(readFileSync(file, 'utf8'));
  for (const part of key.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  if (typeof node !== 'string') throw new Error(`No text ${key} in ${catalogue} of ${locale}`);

  return node.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name] ?? `{{${name}}}`));
}
