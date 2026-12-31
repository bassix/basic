import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  AccordionItem,
  AppearanceMenu,
  Breadcrumbs,
  Icon,
  LanguageLinks,
  LanguageMenu,
  Navigation,
  Pagination,
  SkipLink,
  Tab,
  Tabs,
} from '@basic/components';
import { ViewSwitch } from '@basic/contexts/blog/cards';
import { LANGUAGE_NAMES, SUPPORTED_LOCALES } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { injectLocale } from '../locale';
import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';

const notes = (section: string, keys: readonly string[]): string[] =>
  keys.map(key => `styleguide.navigation.notes.${section}.${key}`);

/** Components: navigation, breadcrumbs, pagination, tabs, accordion, language, header menus, skip link. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ViewSwitch,
    AccordionItem,
    AppearanceMenu,
    Breadcrumbs,
    Icon,
    LanguageMenu,
    Navigation,
    Pagination,
    SkipLink,
    StyleguideNotes,
    StyleguideSection,
    Tab,
    Tabs,
    TranslocoPipe,
  ],
  selector: 'bx-styleguide-navigation',
  styleUrls: ['../styleguide-table.scss', './styleguide-navigation.scss'],
  templateUrl: './styleguide-navigation.html',
})
export class StyleguideNavigation {
  protected readonly listingView = signal<'grid' | 'list'>('grid');
  /** The demo links point to this page, so a click never leaves the style guide. */
  protected readonly page = computed(() => `/${this.locale()}/styleguide/components/navigation`);
  protected readonly locales = SUPPORTED_LOCALES;
  protected readonly targets = computed(() => {
    const targets = this.links.targets();

    return this.locales.map(locale => ({
      locale,
      name: LANGUAGE_NAMES[locale],
      path: this.router.serializeUrl(targets[locale]),
    }));
  });
  /** The states that a link-like control shows besides the normal one. */
  protected readonly states = ['normal', 'hover', 'focus'] as const;
  protected readonly hoverFocus = ['hover', 'focus'] as const;
  /** Pagination at the first, a middle and the last of 12 pages. */
  protected readonly positions = [
    { id: 'first', page: 1 },
    { id: 'middle', page: 6 },
    { id: 'last', page: 12 },
  ] as const;
  protected readonly sizedExamples = [
    { id: 'narrow', kind: 'sized', width: 360, total: 201, state: 'success' },
    { id: 'sized', kind: 'sized', width: 'column', total: 201, state: 'success' },
    { id: 'empty', kind: 'empty', width: 'column', total: 0, state: 'success' },
    { id: 'oneItem', kind: 'oneItem', width: 'column', total: 1, state: 'success' },
    { id: 'loading', kind: 'loading', width: 'column', total: 201, state: 'loading' },
    { id: 'error', kind: 'error', width: 'column', total: 201, state: 'error' },
    { id: 'local', kind: 'local', width: 'column', total: 101, state: 'success' },
    { id: 'fixed', kind: 'local', width: 'column', total: 101, state: 'success' },
    { id: 'independent', kind: 'independent', width: 'column', total: 21, state: 'success' },
  ] as const;
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);
  private readonly localPagination = signal<Record<string, { page: number; size: number }>>({});
  protected readonly paginationState = computed<Record<string, { page: number; size: number }>>(
    () => {
      const requestedSize = Number(this.query()?.get('demoSize'));
      const size = [20, 25, 50, 100].includes(requestedSize) ? requestedSize : 20;
      const requestedPage = Number(this.query()?.get('demoPage'));
      const page =
        Number.isSafeInteger(requestedPage) && requestedPage > 0
          ? Math.min(requestedPage, this.pageCount(201, size))
          : 1;
      return { ...this.localPagination(), sized: { page, size } };
    },
  );
  protected updatePagination(id: string, value: { page: number; size: number }): void {
    if (id === 'sized') {
      void this.router.navigate([], {
        queryParams: { demoPage: value.page, demoSize: value.size },
        queryParamsHandling: 'merge',
        preserveFragment: true,
      });
    } else {
      this.localPagination.update(states => ({ ...states, [id]: value }));
    }
  }
  protected pageCount(total: number, size: number): number {
    return Math.max(1, Math.ceil(total / size));
  }
  protected readonly questions = ['included', 'duration', 'cancel'] as const;

  protected readonly siteNotes = notes('site', ['landmark', 'disclosure', 'escape', 'current']);
  protected readonly breadcrumbNotes = notes('breadcrumbs', ['landmark', 'list', 'current']);
  protected readonly paginationNotes = notes('pagination', [
    'landmark',
    'current',
    'disabled',
    'sizing',
    'local',
  ]);
  protected readonly tabsNotes = notes('tabs', ['tab', 'arrows', 'panel', 'activation']);
  protected readonly accordionNotes = notes('accordion', ['native', 'group', 'motion']);
  protected readonly languageNotes = notes('language', ['path', 'cookie', 'fallback']);
  protected readonly headerMenusNotes = notes('headerMenus', [
    'pattern',
    'keys',
    'language',
    'appearance',
  ]);
  protected readonly skipNotes = notes('skip', ['first', 'visible', 'target']);

  protected readonly siteCode = `<bx-navigation label="Main" [items]="[
  { label: 'Home', href: '/en', current: true },
  { label: 'Services', href: '/en/services', children: [
    { label: 'Consulting', href: '/en/services/consulting' },
    { label: 'Training', href: '/en/services/training' },
  ] },
  { label: 'Contact', href: '/en/contact' },
]" />

<bx-navigation label="Handbook" orientation="side" [items]="handbook" />`;
  protected readonly breadcrumbCode = `<bx-breadcrumbs label="Breadcrumb" [items]="[
  { label: 'Home', href: '/en' },
  { label: 'Services', href: '/en/services' },
  { label: 'Consulting' },
]" />`;
  protected readonly breadcrumbMutedCode = `// page head: pageFrame.head.breadcrumbTone = 'muted'
<bx-breadcrumbs linkTone="muted" label="Breadcrumb" [items]="items" />
<bx-breadcrumbs linkTone="muted" tone="dark" density="compact" label="Breadcrumb" [items]="items" />`;
  protected readonly paginationCode =
    `<bx-pagination label="Pagination" [pages]="12" [(page)]="page" />

<!-- Routed page links own navigation; handle only the atomic size transition. -->
<bx-pagination label="Results" [pages]="pages" [page]="page"
  [size]="size" [total]="total" [sizeChoices]="[20, 24, 48, 96]" sizeParam="limit"
  [state]="state" (paginationChange)="navigate($event)" />

<!-- Local controls never navigate; update one list from the atomic event. -->
<bx-pagination label="Picker" mode="local" [pages]="pages" [page]="page"
  [size]="size" [total]="total" (paginationChange)="updateList($event)" />

<!-- Navigator footer: always stacked, with compact navigation and the Media size profile. -->
<bx-pagination label="Folders" mode="local" layout="stacked" [pages]="pages" [page]="page"
  [size]="size" [total]="total" [sizeChoices]="[20, 24, 48, 96]"
  (paginationChange)="updateList($event)" />

<!-- Fixed-size choices keep the range without a size selector. -->
<bx-pagination label="Picker" mode="local" [pages]="pages" [page]="page"
  [size]="25" [showSizeControl]="false" [total]="total"
  (paginationChange)="updateList($event)" />`;
  protected readonly tabsCode = `<bx-tabs label="Delivery" [(selected)]="tab">
  <bx-tab label="Overview">Overview text</bx-tab>
  <bx-tab label="Details">Details text</bx-tab>
</bx-tabs>

<!-- Optional pills with counts; all panels remain readable without JavaScript. -->
<bx-tabs label="Delivery" variant="pill">
  <bx-tab label="Overview" [badge]="0">Overview text</bx-tab>
  <bx-tab label="Details" [badge]="12">Details text</bx-tab>
</bx-tabs>`;
  protected readonly accordionCode =
    `<bx-accordion-item heading="What is included?" name="faq">Answer</bx-accordion-item>
<bx-accordion-item heading="How long does it take?" name="faq">Answer</bx-accordion-item>`;
  protected readonly languageCode = `<bx-language-switch [active]="locale()" />`;
  protected readonly headerMenusCode = `<bx-language-menu align="start" [active]="locale()" />
<bx-appearance-menu align="start">
  <span appearance-label>{{ 'appearance.label' | transloco }}</span>
  <bx-icon appearance-icon name="palette" />
</bx-appearance-menu>
<!-- The full mobile navigation is also exported from @basic/templates. -->
<button #opener type="button" (click)="overlay.show(opener)">{{ 'shell.menuOpen' | transloco }}</button>
<bx-navigation-overlay #overlay [items]="items" />`;
  protected readonly skipCode = `<bx-skip-link />
<header>...</header>
<main id="main" tabindex="-1">...</main>`;

  protected readonly locale = injectLocale();
  private readonly links = inject(LanguageLinks);
  private readonly router = inject(Router);
}
