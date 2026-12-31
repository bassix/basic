import { NgComponentOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  forwardRef,
  inject,
  input,
} from '@angular/core';
import { OriginRefusal } from '@basic/api';
import { OriginRefusalNotice, type NavigationItem } from '@basic/components';
import { type Locale } from '@basic/i18n';

import { PageFrame } from '../page-frame/page-frame';

import { CookieNoticeHost } from './cookie-notice-host/cookie-notice-host';
import { FOOTER_OPTIONS } from './footer-options';
import { HEADER_OPTIONS } from './header-options';
import { PublicFooter } from './public-footer/public-footer';
import { PublicHeader } from './public-header/public-header';
import { PUBLIC_SHELL } from './shell-context';
import { type ShellLink } from './shell-links';

/**
 * The shell that every public page shares: a sticky header, the main area with the page content, and the footer. The
 * main area is the target of the skip link (`#main`). Put the shell outside the routed content, so a route change
 * never rebuilds the header; the page itself is only content.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PageFrame,
    PublicFooter,
    PublicHeader,
    CookieNoticeHost,
    NgComponentOutlet,
    OriginRefusalNotice,
  ],
  providers: [{ provide: PUBLIC_SHELL, useExisting: forwardRef(() => PublicShell) }],
  selector: 'bx-public-shell',
  styleUrl: './public-shell.scss',
  templateUrl: './public-shell.html',
})
export class PublicShell {
  public readonly focused = input(false);
  protected readonly headerOptions = inject(HEADER_OPTIONS);
  protected readonly footerOptions = inject(FOOTER_OPTIONS);
  protected readonly refusal = inject(OriginRefusal);
  public readonly siteName = input.required<string>();
  public readonly locale = input.required<Locale>();
  /** Entries of the main navigation. */
  public readonly navItems = input.required<readonly ShellLink[]>();
  public readonly footerItems = input<readonly NavigationItem[]>([]);
  public readonly navigationItems = input<readonly NavigationItem[] | null>(null);
  /** Header and footer entries together: where the footer looks up quick links to managed pages. */
  protected readonly pages = computed(() => [
    ...(this.navigationItems() ?? []),
    ...this.footerItems(),
  ]);
  /** Legal pages of the footer; none until the legal pages exist. */
  public readonly legalLinks = input<readonly ShellLink[]>([]);
}
