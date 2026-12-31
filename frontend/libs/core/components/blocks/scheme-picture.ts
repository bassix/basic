import { InjectionToken, type Signal, computed, inject } from '@angular/core';

import { DARK_SCHEME_QUERY, type SchemeChoice } from '../theme-toggle/scheme';
import { ThemeService } from '../theme-toggle/theme-service';

import { type BlockPicture } from './block';

/** A local specimen's scheme; absent on the website, where the visitor's choice applies. */
export const PICTURE_SCHEME = new InjectionToken<Signal<'light' | 'dark'> | null>(
  'PICTURE_SCHEME',
  { factory: () => null },
);

export function injectPictureScheme(): {
  readonly choice: Signal<SchemeChoice>;
  readonly dark: Signal<boolean>;
} {
  const local = inject(PICTURE_SCHEME);
  return local === null
    ? inject(ThemeService)
    : { choice: local, dark: computed(() => local() === 'dark') };
}

/** Scheme selection follows the logo: a media query for system, explicit sources for a visitor choice. */
export function schemePicture(
  light: BlockPicture | null,
  dark: BlockPicture | null,
  choice: SchemeChoice,
  darkScheme: boolean,
): BlockPicture | null {
  if (light === null || dark === null) return light;

  const selected = choice !== 'system' && darkScheme ? dark : light;

  return {
    ...light,
    url: selected.url,
    largest: darkScheme ? dark.largest : light.largest,
    // Both artworks occupy the light image's reserved box, even when their pixel dimensions differ.
    ratio: `${light.width} / ${light.height}`,
    sources:
      choice === 'system'
        ? [
            ...dark.sources.map(source => ({ ...source, media: DARK_SCHEME_QUERY })),
            ...light.sources,
          ]
        : selected.sources,
  };
}
