import { inject } from '@angular/core';

import { BRAND_CONFIG, type BrandConfig } from '../icon/brand-config';

/** Geometric pause/play glyphs in the icon system's 0 -960 960 960 view box, scoped to the pause sign. */
export const MOTION_ICONS = {
  pause: 'M300-200v-560h100v560H300Zm260 0v-560h100v560H560Z',
  play_arrow: 'M340-200v-560l440 280-440 280Z',
} as const;

export type MotionIconName = keyof typeof MOTION_ICONS;

export function motionIcons(): BrandConfig {
  const brand = inject(BRAND_CONFIG, { skipSelf: true });
  return { ...brand, icons: { ...brand.icons, ...MOTION_ICONS } };
}
