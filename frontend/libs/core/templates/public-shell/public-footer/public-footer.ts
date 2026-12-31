import { DOCUMENT, NgComponentOutlet, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  InjectionToken,
  DestroyRef,
  afterNextRender,
  signal,
  computed,
  type Type,
  inject,
  input,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { OperatorApi } from '@basic/api';
import {
  AppearanceMenu,
  Button,
  ConsentState,
  LanguageSwitch,
  Navigation,
  type NavigationItem,
  ThemeService,
  type LogoImage,
} from '@basic/components';
import { type Locale } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';
import { catchError, of } from 'rxjs';

import { Logo } from '../../logo/logo';
import { PageFrame } from '../../page-frame/page-frame';
import { DeveloperCredit } from '../developer-credit/developer-credit';
import { FOOTER_OPTIONS, type FooterColumn, type FooterPageLink } from '../footer-options';
import { HEADER_OPTIONS, type ShellSlot } from '../header-options';
import { pageKey } from '../navigation-links';
import { OperatorBlock } from '../operator-block/operator-block';
import { type ShellLink, shellLinks } from '../shell-links';
import { SHELL_LOCALES } from '../shell-locales';

/** The year of the copyright line; a token, so a spec can fix it (server and browser both read the clock). */
export const CURRENT_YEAR = new InjectionToken<number>('CURRENT_YEAR', {
  providedIn: 'root',
  factory: () => new Date().getFullYear(),
});

const isPage = (link: ShellLink | FooterPageLink): link is FooterPageLink => 'page' in link;
const flatten = (items: readonly NavigationItem[]): NavigationItem[] =>
  items.flatMap(item => [item, ...flatten(item.children ?? [])]);
const key = (slot: ShellSlot | null | undefined): string | null =>
  typeof slot === 'string' ? slot : null;
const component = (slot: ShellSlot | null | undefined): Type<unknown> | null =>
  typeof slot === 'function' ? slot : null;

/**
 * Shared public footer: operator, public contacts and available legal pages, followed by copyright and settings.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-bar]': 'options.bar ?? null',
    '[attr.data-footer-surface]': 'options.surface ?? null',
    '[class.compact-bar]': "options.barDensity === 'compact'",
    '[class.compact]': "options.density === 'compact'",
    '[attr.data-link-style]': "options.linkStyle === 'muted' ? 'muted' : null",
    '[style.--footer-brand-cols]': 'brandRow ? brandCols() : null',
    '[style.--footer-brand-region]': 'brandRow ? brandRegion() : null',
    '[style.--footer-brand-claim]': 'brandRow ? brandClaim() : null',
    '[attr.data-brand]': "brandRow ? 'row' : null",
  },
  imports: [
    Logo,
    Button,
    DeveloperCredit,
    Navigation,
    NgComponentOutlet,
    NgTemplateOutlet,
    AppearanceMenu,
    LanguageSwitch,
    OperatorBlock,
    PageFrame,
    RouterLink,
    TranslocoPipe,
  ],
  selector: 'bx-public-footer',
  styleUrl: './public-footer.scss',
  templateUrl: './public-footer.html',
})
export class PublicFooter {
  protected readonly consent = inject(ConsentState);
  public readonly siteName = input.required<string>();
  public readonly locale = input.required<Locale>();
  public readonly navigationItems = input<readonly NavigationItem[]>([]);
  public readonly legalLinks = input<readonly ShellLink[]>([]);
  /** The Pages structure (header and footer), where quick links to managed pages are looked up. */
  public readonly pages = input<readonly NavigationItem[]>([]);

  private readonly operator = toSignal(
    inject(OperatorApi)
      .get()
      .pipe(catchError(() => of(null))),
    { initialValue: null },
  );
  protected readonly developer = computed(() => {
    const developer = this.operator()?.developer;
    return developer?.company.trim() ? developer : null;
  });
  protected readonly year = inject(CURRENT_YEAR);
  protected readonly legal = shellLinks(this.legalLinks, this.locale);

  protected readonly options = inject(FOOTER_OPTIONS);
  private readonly routeLinks = shellLinks(
    () => (this.options.quickLinks ?? []).filter((link): link is ShellLink => !isPage(link)),
    this.locale,
  );
  /** The quick links in their order: route keys localized, managed pages from the structure (absent ones skipped). */
  protected readonly quickLinks = computed(() => {
    const routes = this.routeLinks();
    const pages = flatten(this.pages());
    let next = 0;

    return (this.options.quickLinks ?? []).flatMap(link => {
      if (!isPage(link)) {
        const item = routes[next];

        next += 1;

        return item ? [item] : [];
      }
      const target = pages.find(item => item.key === pageKey(link.page));

      return target ? [target] : [];
    });
  });
  protected readonly bandDark = this.options.bar === 'band-dark';
  protected readonly darkBar = this.options.bar === 'dark' || this.bandDark;
  protected readonly multilingual = inject(SHELL_LOCALES).length > 1;
  protected readonly brandLanguages =
    this.multilingual && this.options.languagePlacement === 'brand';
  protected readonly languageBandDark = this.brandLanguages
    ? this.options.surface === 'band-dark'
    : this.bandDark || (!this.darkBar && this.options.surface === 'band-dark');
  protected readonly localeLogo = computed(
    (): LogoImage | null => this.header.logoByLocale?.[this.locale()] ?? null,
  );
  private readonly header = inject(HEADER_OPTIONS);
  protected readonly positions = computed((): Partial<Record<FooterColumn, number>> | null => {
    const hidden = this.options.hideColumns ?? [];
    const order =
      this.options.columnOrder ??
      (hidden.length > 0 || this.options.columns === 'row' ? [] : undefined);

    if (order === undefined) {
      return null;
    }
    const present: FooterColumn[] = (['operator', 'contact'] as const).filter(
      column => !hidden.includes(column),
    );

    if (this.quickLinks().length > 0 && !hidden.includes('quick')) {
      present.push('quick');
    }
    if (this.legal().length > 0) {
      present.push('legal');
    }
    const ordered = [...new Set([...order, ...present])].filter(column => present.includes(column));

    return Object.fromEntries(ordered.map((column, index) => [column, index + 1]));
  });
  private readonly narrow = signal(false);
  protected readonly claimAfterColumns = computed(
    () => this.options.claimPosition === 'after-columns' && this.narrow(),
  );

  constructor() {
    if (this.options.claimPosition !== 'after-columns') {
      return;
    }
    const document = inject(DOCUMENT);
    const destroyRef = inject(DestroyRef);

    // Move the single template in the DOM as well as visually, following the project's md token.
    afterNextRender(() => {
      const view = document.defaultView;
      const md = view
        ?.getComputedStyle(document.documentElement)
        .getPropertyValue('--bx-breakpoint-md')
        .trim();

      if (!view?.matchMedia || !md) {
        return;
      }
      const query = view.matchMedia(`(width < ${md})`);
      const update = (): void => this.narrow.set(query.matches);

      update();
      query.addEventListener('change', update);
      destroyRef.onDestroy(() => query.removeEventListener('change', update));
    });
  }

  protected readonly claimKey = key(this.options.claim);
  protected readonly claimComponent = component(this.options.claim);
  protected readonly bottomKey = key(this.options.bottom);
  protected readonly bottomComponent = component(this.options.bottom);
  /** The brand joins the row of columns (a container query of 72rem decides whether the row is wide enough). */
  protected readonly brandRow = this.options.brand === 'row' && this.options.columns === 'row';
  private readonly logoCell = !!this.options.logo || this.brandLanguages;
  private readonly hasClaim = this.claimKey !== null || this.claimComponent !== null;
  private readonly firstColumn = this.logoCell ? 2 : 1;
  protected readonly brandRegion = computed(() => this.firstColumn);
  protected readonly brandClaim = computed(() => this.firstColumn + 1);
  /** The grid of the wide row: the logo as wide as it is, the columns and the claim as wide as their content. */
  protected readonly brandCols = computed(() =>
    [
      ...(this.logoCell ? ['auto'] : []),
      'minmax(min-content, max-content)',
      ...(this.hasClaim ? ['minmax(min-content, max-content)'] : []),
    ].join(' '),
  );
  protected readonly navigationRow = this.options.navigation === 'row';
  protected readonly hidden = this.options.hideColumns ?? [];
  /** The language order is the header option, so the footer switch lists the languages like the header. */
  protected readonly languageOrder = inject(HEADER_OPTIONS).languageOrder ?? [];
  protected readonly inlineLanguages = this.options.languageSwitch === 'inline';
  /** The appearance menu follows the header option and disappears on a site pinned to one scheme. */
  protected readonly showAppearance =
    (inject(HEADER_OPTIONS).appearance ?? true) && !inject(ThemeService).pinned && !this.darkBar;
}
