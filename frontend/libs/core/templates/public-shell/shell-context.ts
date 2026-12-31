import { InjectionToken, type Signal } from '@angular/core';
import { type NavigationItem } from '@basic/components';
import { type Locale } from '@basic/i18n';

import { type ShellLink } from './shell-links';

/** Live shell data for replacement parts; signals follow navigation and the focused task-page frame. */
export interface ShellContext {
  readonly siteName: Signal<string>;
  readonly locale: Signal<Locale>;
  readonly focused: Signal<boolean>;
  readonly navItems: Signal<readonly ShellLink[]>;
  readonly navigationItems: Signal<readonly NavigationItem[] | null>;
  readonly footerItems: Signal<readonly NavigationItem[]>;
  readonly legalLinks: Signal<readonly ShellLink[]>;
}

/** Available below bx-public-shell, including inside either dynamically rendered replacement. */
export const PUBLIC_SHELL = new InjectionToken<ShellContext>('PUBLIC_SHELL');
