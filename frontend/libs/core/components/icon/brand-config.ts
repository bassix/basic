import { InjectionToken } from '@angular/core';

import generated from '#brand';

/** One image of the logo: the light artwork, optionally another for the dark scheme, and its size in px. */
export interface LogoImage {
  /** Path below `assets/brand/`, for example `header/logo.svg`. */
  readonly light: string;
  readonly dark?: string;
  readonly width: number;
  readonly height: number;
}

/**
 * What a build-out gives the brand in `libs/project/brand/brand.json` (R-41-01, docs/extension-points.md): its logo as
 * an image (the starter's inline mark when absent) and Material Symbols icons beyond the starter's. `yarn tokens:build`
 * validates the file and writes it to `libs/project/basics-generated/brand.json`, which only this token reads.
 */
export interface BrandConfig {
  readonly logo: Partial<Record<'full' | 'wordmark' | 'mark', LogoImage>> | null;
  readonly icons: Readonly<Record<string, string>>;
}

const config: BrandConfig = generated;

export const BRAND_CONFIG = new InjectionToken<BrandConfig>('BRAND_CONFIG', {
  factory: () => config,
});
