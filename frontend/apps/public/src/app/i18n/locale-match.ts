import { type CanMatchFn, type UrlSegment } from '@angular/router';
import { isLocale } from '@basic/i18n';

/** Matches `:lang` only for the seven supported languages; everything else falls through to the not-found route. */
export const localeMatch: CanMatchFn = (_route, segments: UrlSegment[]) =>
  isLocale(segments[0]?.path);
