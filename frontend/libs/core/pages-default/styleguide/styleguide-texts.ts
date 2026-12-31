import { type TranslocoScope } from '@jsverse/transloco';

/**
 * The texts of the style guide in the Transloco scope `styleguide` (keys `styleguide.*`): loaded with the route, so
 * no other page downloads them. One catalogue per language under libs/core/i18n/<locale>/styleguide.json.
 */
export const STYLEGUIDE_SCOPE: TranslocoScope = {
  scope: 'styleguide',
  loader: {
    en: () => import('@basic/i18n/en/styleguide.json'),
    de: () => import('@basic/i18n/de/styleguide.json'),
    pl: () => import('@basic/i18n/pl/styleguide.json'),
    fr: () => import('@basic/i18n/fr/styleguide.json'),
    es: () => import('@basic/i18n/es/styleguide.json'),
    nl: () => import('@basic/i18n/nl/styleguide.json'),
    it: () => import('@basic/i18n/it/styleguide.json'),
  },
};
