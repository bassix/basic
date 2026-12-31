import { join } from 'node:path';

import { publicTranslation as readPublicTranslation } from '../../tools/public-translations.mjs';

/** Use the same merged public texts for every browser journey, including build-out conformance. */
export function publicTranslation(locale: string, key: string): string {
  return readPublicTranslation(locale, key, join(__dirname, '../..'));
}
