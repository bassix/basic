import { InjectionToken } from '@angular/core';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';

/**
 * Shell presentation follows the site languages. A contained preview may supply its own list without changing routing.
 */
export const SHELL_LOCALES = new InjectionToken<readonly Locale[]>('SHELL_LOCALES', {
  providedIn: 'root',
  factory: () => SUPPORTED_LOCALES,
});
