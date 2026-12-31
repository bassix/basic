import { DOCUMENT, NgComponentOutlet, NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  Injector,
  inject,
  input,
  linkedSignal,
  signal,
  type Type,
  viewChild,
} from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import {
  AppearanceMenu,
  Icon,
  IconButton,
  LanguageMenu,
  LanguageSwitch,
  Navigation,
  type NavigationItem,
  ThemeService,
  ThemeSwitcher,
  ThemeToggle,
} from '@basic/components';
import { ProfileEditing } from '@basic/contexts/accounts/session';
import { type Locale, localizeSegments } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { Logo, type LogoVariant } from '../../logo/logo';
import { PageFrame } from '../../page-frame/page-frame';
import { AccountEntry } from '../account-entry/account-entry';
import { AccountState } from '../account-state';
import {
  HEADER_OPTIONS,
  type HeaderCta,
  type HeaderOptions,
  type ShellSlot,
} from '../header-options';
import { pageKey } from '../navigation-links';
import { NavigationOverlay } from '../navigation-overlay/navigation-overlay';
import { type ShellLink, shellLinks } from '../shell-links';
import { SHELL_LOCALES } from '../shell-locales';

import { PageEditState } from './page-edit-state';

/**
 * The header of the public pages: sticky and translucent, the logo on the left, the main navigation beside it or in the
 * middle, a language menu, an appearance menu (compact menu buttons) and the account entry on the right. Below 64rem
 * of available header space (relative to the current root text size),
 * the bar keeps the logo, the account entry and a menu button that opens a full-screen overlay (the modal dialog: focus
 * stays inside, Escape closes it) with the navigation and the full-size switchers. The overlay locks the scroll of the
 * page behind it, closes after a navigation or when a link in it is activated, and gives focus back to the menu button.
 * A wide bar whose tools leave less room than the shortest form of the navigation shows the menu button too, and keeps
 * its tools (issue 2683): the texts decide, not a width.
 *
 * The options (`HeaderOptions`) come from `provideHeaderOptions` of the website; an input overrides one of them. The
 * focused variant (`navigation` false) has no main navigation and no menu button: the two menus stay in the bar.
 * `preview` shows the header as an example inside another page (the style guide): the desktop bar, the phone bar or
 * the phone bar with the open menu, whatever the width of the window; it does not stick, and the logo and the
 * navigation, which would leave the page, are inert.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AccountEntry,
    AppearanceMenu,
    Icon,
    IconButton,
    LanguageMenu,
    LanguageSwitch,
    Logo,
    Navigation,
    NavigationOverlay,
    NgComponentOutlet,
    NgTemplateOutlet,
    PageFrame,
    RouterLink,
    RouterLinkActive,
    ThemeSwitcher,
    ThemeToggle,
    TranslocoPipe,
  ],
  host: {
    '[attr.data-bar]': "preview() ?? 'responsive'",
    '[attr.data-crowded]': "crowded() ? '' : null",
    '[attr.data-nav]': "navigation() ? (layout() === 'two-row' ? 'row' : align()) : 'none'",
    '[attr.data-layout]': 'layout()',
    '[attr.data-phone-height]': 'phoneHeight()',
    '[attr.data-row-align]': "rowAlign() === 'start' ? null : rowAlign()",
    '[attr.data-row-band]': "rowBand() === 'none' ? null : rowBand()",
  },
  selector: 'bx-public-header',
  styleUrls: ['./public-header.scss', './public-header-layout.scss'],
  templateUrl: './public-header.html',
})
export class PublicHeader {
  public readonly siteName = input.required<string>();
  public readonly locale = input.required<Locale>();
  public readonly items = input.required<readonly ShellLink[]>();

  private readonly options = inject(HEADER_OPTIONS);

  public readonly align = input<HeaderOptions['align']>(this.options.align);
  public readonly navigation = input(this.options.navigation, { transform: booleanAttribute });
  public readonly account = input(this.options.account, { transform: booleanAttribute });
  public readonly cart = input<Type<unknown> | null>(this.options.cart ?? null);
  public readonly logo = input<LogoVariant>(this.options.logo);
  public readonly logoCompact = input<LogoVariant | null>(this.options.logoCompact ?? null);
  public readonly phoneHeight = input<NonNullable<HeaderOptions['phoneHeight']>>(
    this.options.phoneHeight ?? 'default',
  );
  public readonly cta = input<HeaderCta | null>(this.options.cta ?? null);
  public readonly claim = input<ShellSlot | null>(this.options.claim ?? null);
  public readonly layout = input<NonNullable<HeaderOptions['layout']>>(
    this.options.layout ?? 'single',
  );
  public readonly languageSwitch = input<NonNullable<HeaderOptions['languageSwitch']>>(
    this.options.languageSwitch ?? 'menu',
  );
  public readonly rowAlign = input<NonNullable<HeaderOptions['rowAlign']>>(
    this.options.rowAlign ?? 'start',
  );
  public readonly rowBand = input<NonNullable<HeaderOptions['rowBand']>>(
    this.options.rowBand ?? 'none',
  );
  public readonly languageOrder = input<readonly Locale[]>(this.options.languageOrder ?? []);
  protected readonly multilingual = inject(SHELL_LOCALES).length > 1;
  public readonly logoByLocale = input<NonNullable<HeaderOptions['logoByLocale']>>(
    this.options.logoByLocale ?? {},
  );
  public readonly appearance = input(this.options.appearance ?? true, {
    transform: booleanAttribute,
  });
  /** An inert style guide example; real links are always permission checked after hydration. */
  public readonly editPreview = input(false);
  protected readonly edit = inject(PageEditState);
  protected readonly profileEditing = inject(ProfileEditing);
  protected readonly accountState = inject(AccountState);
  protected readonly narrow = signal(false);
  protected readonly editHref = computed(() =>
    this.preview() !== undefined
      ? this.editPreview()
        ? '/admin/content/example?lang=' + this.locale()
        : null
      : this.edit.href(),
  );
  protected readonly editInMenu = computed(
    () => this.narrow() && this.account() && this.accountState.shown(),
  );
  public readonly preview = input<'desktop' | 'phone' | 'menu'>();

  public readonly navigationItems = input<readonly NavigationItem[] | null>(null);
  private readonly fallbackLinks = shellLinks(this.items, this.locale);
  // Both the bar and the menu render ctaLink when the commands exist.
  protected readonly links = computed(() => {
    const links = this.navigationItems() ?? this.fallbackLinks();
    const commands = this.ctaCommands();
    if (!this.cta()?.replacesEntry || commands === null) return links;

    const target = commands.slice(2).join('/');
    return links.filter(item => {
      if (item.external || item.group || item.children?.length) return true;
      const path = pageKey(item.href).split('/');
      return localizeSegments(path, this.locale()).join('/') !== target;
    });
  });
  /** The router commands of the call to action: language prefix, localized path. */
  protected readonly ctaCommands = computed(() => {
    const cta = this.cta();

    return cta === null
      ? null
      : [
          '/',
          this.locale(),
          ...localizeSegments(cta.path.split('/').filter(Boolean), this.locale()),
        ];
  });
  /** The logo image of the visitor's language, when the options name one. */
  protected readonly localeLogo = computed(() => this.logoByLocale()[this.locale()] ?? null);
  protected readonly menuOpen = signal(false);
  /** The appearance menu is offered unless the option hides it or the site is pinned to one scheme. */
  protected readonly showAppearance = computed(() => this.appearance() && !this.theme.pinned);
  /** The claim as a translation key or as a component. */
  protected readonly claimKey = computed(() => {
    const claim = this.claim();

    return typeof claim === 'string' ? claim : null;
  });
  protected readonly claimComponent = computed(() => {
    const claim = this.claim();

    return typeof claim === 'function' ? claim : null;
  });
  private readonly theme = inject(ThemeService);

  private readonly bar = viewChild.required<ElementRef<HTMLElement>>('bar');
  private readonly tools = viewChild.required<ElementRef<HTMLElement>>('tools');
  private readonly barWidth = signal(0);
  private readonly toolsWidth = signal(0);
  /**
   * The bar width from which the navigation is tried again. Other links, another language or other tools start over;
   * the tools keep their width while the navigation is away, so the two states never alternate.
   */
  private readonly neededWidth = linkedSignal<unknown, number>({
    source: () => [this.links(), this.locale(), this.align(), this.layout(), this.toolsWidth()],
    computation: () => 0,
  });
  /** The tools leave less room than the shortest form of the navigation needs. */
  protected readonly crowded = computed(() => this.barWidth() < this.neededWidth());

  private readonly button = viewChild<string, ElementRef<HTMLElement>>('menuButton', {
    read: ElementRef,
  });

  constructor() {
    const document = inject(DOCUMENT);
    const root = document.documentElement;
    const injector = inject(Injector);
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    effect(() => {
      if (this.editHref() === null && document.activeElement?.matches('.edit-tool')) {
        afterNextRender(
          () =>
            element
              .querySelector<HTMLElement>('bx-account-entry button, bx-account-entry a')
              ?.focus(),
          { injector },
        );
      }
    });
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

    this.observeRoom();

    // A second row makes the header taller than its token. The row's height goes to `--bx-header-extra`, which the
    // sticky offsets (`top-sticky-offset`) add to the header token; one bar leaves the variable unset.
    const destroyRef = inject(DestroyRef);

    afterNextRender(() => {
      if (this.preview() !== undefined || typeof ResizeObserver === 'undefined') {
        return;
      }

      const observer = new ResizeObserver(() => {
        const header = host.querySelector<HTMLElement>('header');
        const bar = host.querySelector<HTMLElement>('.bar');

        if (bar) {
          const rem = Number.parseFloat(getComputedStyle(root).fontSize) || 16;
          this.narrow.set(bar.getBoundingClientRect().width < 18 * rem);
        }

        if (header && bar && this.layout() === 'two-row' && this.preview() === undefined) {
          root.style.setProperty(
            '--bx-header-extra',
            toRem(
              header.offsetHeight - bar.offsetHeight,
              Number.parseFloat(getComputedStyle(root).fontSize),
            ),
          );
        } else {
          root.style.removeProperty('--bx-header-extra');
        }
      });
      const header = host.querySelector<HTMLElement>('header');

      if (header) {
        observer.observe(header);
        const bar = host.querySelector<HTMLElement>('.bar');
        if (bar) observer.observe(bar);
      }
      destroyRef.onDestroy(() => {
        observer.disconnect();
        root.style.removeProperty('--bx-header-extra');
      });
    });
  }

  /** The navigation lacks `missing` px in the bar as wide as it is now. */
  protected makeRoom(missing: number): void {
    if (missing > 0) {
      this.readRoom();
      this.neededWidth.set(this.barWidth() + missing);
    }
  }

  private readRoom(): void {
    this.barWidth.set(this.bar().nativeElement.clientWidth);
    this.toolsWidth.set(this.tools().nativeElement.offsetWidth);
  }

  /** Also in a preview, whose frame can be narrower than the bar it pictures. */
  private observeRoom(): void {
    const destroyRef = inject(DestroyRef);

    afterNextRender(() => {
      if (typeof ResizeObserver === 'undefined') {
        return;
      }

      const observer = new ResizeObserver(() => this.readRoom());

      observer.observe(this.bar().nativeElement);
      observer.observe(this.tools().nativeElement);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  protected openMenu(): void {
    // the menu preview pictures the open overlay; it has no dialog to open
    if (this.preview() === 'menu') {
      return;
    }
    // Safari and Firefox on macOS do not focus a button on click; focus it so the dialog can give focus back
    this.button()?.nativeElement.querySelector('button')?.focus();
    this.menuOpen.set(true);
  }
}

/** A measured length in px as rem for the given root font size (project rule: rem only); 16 px if it is unknown. */
export function toRem(px: number, rootFontSize: number): string {
  const base = Number.isFinite(rootFontSize) && rootFontSize > 0 ? rootFontSize : 16;

  return `${Math.round((px / base) * 10000) / 10000}rem`;
}
