import { InjectionToken } from '@angular/core';

/** The name of the site for pages that show it in their content (the summary of a sent request); a website sets it. */
export const SITE_NAME = new InjectionToken<string>('SITE_NAME', {
  providedIn: 'root',
  factory: () => '',
});
