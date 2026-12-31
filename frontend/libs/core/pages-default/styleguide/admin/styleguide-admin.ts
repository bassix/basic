import { NgTemplateOutlet } from '@angular/common';
import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import {
  Avatar,
  Badge,
  type BadgeTone,
  Button,
  Card,
  Checkbox,
  FormFieldWrapper,
  Icon,
  type IconName,
  Input,
  Link,
  MenuButton,
  PageAnchor,
  RadioGroup,
  SectionFooter,
  SectionNav,
  Table,
  type TableColumn,
  ThemeService,
} from '@basic/components';
import { AdminLayout, type AdminLayoutMode, AdminNav, type AdminNavHome } from '@basic/templates';
import { TranslocoPipe } from '@jsverse/transloco';

import { CommandPalette } from '../../../features/admin-layout/command-palette/command-palette';
import { injectLocale } from '../locale';
import { StyleguideNotes } from '../notes/styleguide-notes';
import { injectScopedTexts } from '../scoped-texts';
import { StyleguideSection } from '../section/styleguide-section';
import { SCHEMES } from '../styleguide-data';
import { ThemeStage } from '../themes/theme-stage';

import { AdminHintDemo } from './admin-hint-demo';
import { AdminMediaDetailDemo } from './admin-media-detail-demo';
import { VisibilityPeriodDemo } from './visibility-period-demo';

/** The admin variants of R-22-12, each shown in the light and the dark scheme. */
export const ADMIN_VARIANTS = [
  'tableHeader',
  'formRow',
  'sidebarEntry',
  'palette',
  'states',
  'profiles',
  'blocked',
  'forbidden',
  'hint',
  'media-detail',
  'visibility-period',
] as const;

export type AdminVariant = (typeof ADMIN_VARIANTS)[number];

/** The code of each variant, as the admin pages write it. */
const VARIANT_CODE: Readonly<Record<AdminVariant, string>> = {
  'visibility-period':
    '<bx-visibility-period [(from)]="from" [(until)]="until" subject="content" />',
  'media-detail':
    '<bx-badge tone="neutral" icon="lock">Not released</bx-badge>\n<bx-admin-hint hintId="media.preview-access" compact [label]="aboutPreview">Explanation</bx-admin-hint>',
  hint: '<bx-admin-hint hintId="settings.cookies" [label]="title">Explanation</bx-admin-hint>',
  tableHeader: '<bx-table [caption]="caption" [columns]="columns" [rows]="rows" link="href" />',
  formRow: `<!-- sections: { id, title, changes, group? } -->
<bx-section-nav [sections]="sections" [label]="label" />
<bx-form-field [label]="label" [hint]="hint" [error]="error" [required]="true">
  <bx-input [formField]="form.siteName" />
</bx-form-field>
<bx-section-footer [changes]="changes" (discard)="discard()" (save)="save()" />`,
  palette:
    '<bx-command-palette [navigation]="homes" [session]="session" [descriptors]="modules" />',
  sidebarEntry: `<bx-admin-nav place="sidebar" [navigation]="homes" [open]="open" />
<bx-admin-nav place="rail" rail [navigation]="homes" />`,
  states: '<bx-badge tone="error">Delivery failed</bx-badge>',
  profiles: `<fieldset>
  <legend>Profiles</legend>
  <bx-form-field [hint]="adminWarning"><bx-checkbox name="ROLE_ADMIN">Administrator</bx-checkbox></bx-form-field>
</fieldset>`,
  blocked: `<bx-button variant="danger" [disabled]="true">Deactivate</bx-button>
<p class="reason"><bx-icon name="info" />At least one active administrator must remain.</p>`,
  forbidden: `<p>{{ 'admin.forbidden.text' | transloco }}</p>
<a routerLink="/">{{ 'admin.forbidden.back' | transloco }}</a>`,
};

/** The states of a staff account (R-32-34), each a word in a badge whose tone only repeats it. */
export const ADMIN_STATES: readonly { readonly id: string; readonly tone: BadgeTone }[] = [
  { id: 'pending', tone: 'info' },
  { id: 'expired', tone: 'warning' },
  { id: 'revoked', tone: 'neutral' },
  { id: 'invalidated', tone: 'warning' },
  { id: 'deliveryFailed', tone: 'error' },
  { id: 'active', tone: 'success' },
  { id: 'deactivated', tone: 'neutral' },
];

/** The layout modes of the admin frame (R-32-01): the width of a page; each admin page declares one. */
export const ADMIN_MODES: readonly AdminLayoutMode[] = ['reading', 'form', 'workspace'];

/**
 * Admin variants (R-32-02, R-22-12): the chosen admin variants, each once in the light and once in the dark scheme of
 * the active theme (ThemeStage), or the admin layout as the app uses it, with its three layout modes. Static examples
 * without routes, login or data.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Avatar,
    MenuButton,
    SectionNav,
    SectionFooter,
    AdminLayout,
    CommandPalette,
    AdminNav,
    VisibilityPeriodDemo,
    AdminHintDemo,
    AdminMediaDetailDemo,
    Badge,
    Button,
    Card,
    Checkbox,
    FormFieldWrapper,
    Icon,
    Input,
    Link,
    NgTemplateOutlet,
    RadioGroup,
    StyleguideNotes,
    StyleguideSection,
    Table,
    ThemeStage,
    TranslocoPipe,
  ],
  selector: 'bx-styleguide-admin',
  styleUrls: [
    '../styleguide-table.scss',
    '../shells/styleguide-shells.scss',
    './styleguide-admin.scss',
    './styleguide-admin-panel.scss',
  ],
  templateUrl: './styleguide-admin.html',
})
export class StyleguideAdmin {
  protected readonly changes = signal(2);
  /** The variants this place shows, in this order. */
  public readonly variants = input<readonly AdminVariant[]>([]);
  /** Shows the admin layout with its modes instead of variants. */
  public readonly layout = input(false, { transform: booleanAttribute });

  protected readonly anchors = inject(PageAnchor);
  protected readonly theme = inject(ThemeService).theme;
  protected readonly schemes = SCHEMES;
  protected readonly states = ADMIN_STATES;
  protected readonly modes = ADMIN_MODES;
  /** The mode of the layout example. */
  protected readonly mode = signal<AdminLayoutMode>('workspace');
  protected readonly modeOptions = computed(() =>
    ADMIN_MODES.map(value => ({ value, label: this.modeTexts()[value] })),
  );
  protected readonly variantCode = VARIANT_CODE;
  protected readonly profiles = ['admin', 'editorial', 'contact'] as const;
  protected readonly layoutNotes = ['landmarks', 'collapse', 'drawer'].map(
    key => `styleguide.admin.layout.notes.${key}`,
  );

  /** The path of this style guide page: the example links that stay on the page lead here. */
  protected readonly here = computed(() => this.anchors.path().split('?')[0] ?? '');

  /** The example links lead to pages of this site, named after them; only the style guide is current. */
  protected readonly navigation = computed<AdminNavHome[]>(() => {
    const texts = this.navTexts();
    const locale = this.locale();
    const home = (
      id: string,
      icon: IconName,
      label: string,
      href: string,
      current = false,
    ): AdminNavHome => ({
      id,
      label,
      icon,
      slot: 'work',
      links: [],
      link: { label, href, ...(current ? { current } : {}) },
    });

    return [
      home('styleguide', 'palette', texts.styleguide, this.here(), true),
      home('start', 'dashboard', texts.start, `/${locale}`),
      home('contact', 'badge', texts.contact, `/${locale}/contact`),
    ];
  });

  /** The ids of the homes the sidebar specimen shows open. */
  protected readonly specimenOpen: ReadonlySet<string> = new Set(['content']);

  /**
   * The homes of the sidebar specimen, which `bx-admin-nav` renders as the layout does: one link home that is the
   * current page, one open home with its current entry, one closed home with a count (a number pill on the full
   * sidebar, a bubble on the rail).
   */
  protected readonly navigationSpecimen = computed<AdminNavHome[]>(() => {
    const texts = this.entryTexts();

    return [
      {
        id: 'dashboard',
        label: texts.current,
        icon: 'dashboard',
        slot: 'work',
        links: [],
        link: { label: texts.current, href: '/' },
      },
      {
        id: 'content',
        label: texts.content,
        icon: 'edit_note',
        slot: 'work',
        active: true,
        links: [
          { label: texts.pages, href: '/content', current: true },
          { label: texts.posts, href: '/content/posts' },
          { label: texts.settings, href: '/content/blog-settings' },
        ],
      },
      {
        id: 'contact',
        label: texts.contact,
        icon: 'badge',
        slot: 'work',
        links: [
          {
            label: texts.other,
            href: '/contact/requests',
            badge: { count: 7, tone: 'info', text: texts.countNew.replace('{{count}}', '7') },
          },
          { label: texts.settings, href: '/contact/settings' },
        ],
      },
      {
        id: 'settings',
        label: texts.settings,
        icon: 'settings',
        slot: 'foot',
        links: [
          { label: texts.all, href: '/settings' },
          { label: texts.website, href: '/settings/website' },
          { label: texts.design, href: '/settings/design' },
          { label: texts.legal, href: '/settings/legal' },
          { label: texts.protection, href: '/settings/form-protection' },
          { label: texts.security, href: '/settings/security' },
        ],
      },
    ];
  });

  protected readonly heading = computed(() => this.navTexts().styleguide);
  protected readonly crumbs = computed(() => [{ label: this.navTexts().start }]);
  protected readonly columns = computed<TableColumn[]>(() => {
    const texts = this.columnTexts();

    return [
      { key: 'name', label: texts.name, sortable: true },
      { key: 'subject', label: texts.subject },
      { key: 'received', label: texts.received, type: 'date', sortable: true },
    ];
  });

  // bx-table hands the address to RouterLink as a path: a fragment or query would be encoded into it, so the rows
  // link to this page of the style guide and a click stays on it
  protected readonly rows = computed(() => {
    const href = this.here();
    const texts = this.columnTexts();

    return [
      { name: 'Ada Lovelace', subject: texts.subjectA, received: '2026-10-29T09:12:00Z', href },
      { name: 'Grace Hopper', subject: texts.subjectB, received: '2026-10-28T16:40:00Z', href },
    ];
  });

  protected readonly panelExamples = ['page', 'dialog', 'narrow'] as const;
  protected readonly workspaceRows = [
    { id: 'start', status: 'published', tone: 'success' },
    { id: 'services', status: 'draft', tone: 'neutral' },
    { id: 'contact', status: 'published', tone: 'success' },
  ] as const;
  protected readonly sidePanelCode = `/* Stack below xl; pin beside the workspace from xl. */
.workspace { @apply grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-2; }
.inspector { @apply min-w-0 xl:side-panel; }
/* These reference stages explicitly demonstrate split and stacked layouts.
   Real screens choose their split breakpoint, as above.
   Page offset: the local header height plus layout.stickyGap.
   A bounded scroll area can use side-panel-scrollport;
   a dialog body can use side-panel-dialog-scrollport.
   Both need a definite height; Structure shows these bounded variants.
   These reference stages keep all content visible without scrollports. */
<div class="workspace">
  <div>Workspace</div>
  <aside class="inspector"><bx-card [heading]="selectedPage.title">
    <!-- Selected page details and Open / Edit actions. -->
  </bx-card></aside>
</div>`;

  protected readonly adminCode =
    `<bx-admin-layout [navigation]="links" [breadcrumbs]="crumbs" [heading]="title" [pageActions]="actions" mode="form">
  <bx-logo brand [label]="siteName" />
  <bx-menu-button actions icon="account_circle" [label]="account">
    <bx-avatar menu-trigger size="sm" [name]="name" />
    <button role="menuitem" tabindex="-1">{{ signOut }}</button>
  </bx-menu-button>
  <router-outlet />
</bx-admin-layout>`;
  private readonly locale = injectLocale();
  private readonly navTexts = injectScopedTexts('admin.layout.nav', [
    'styleguide',
    'start',
    'contact',
  ]);
  protected readonly entryTexts = injectScopedTexts('admin.sidebarEntry', [
    'current',
    'other',
    'contact',
    'content',
    'pages',
    'posts',
    'countNew',
    'moduleOn',
    'manageModule',
    'requiresMail',
    'settings',
    'all',
    'website',
    'design',
    'legal',
    'protection',
    'security',
    'regionFull',
    'regionRail',
  ]);
  private readonly modeTexts = injectScopedTexts('admin.layout.modes.names', ADMIN_MODES);
  private readonly columnTexts = injectScopedTexts('admin.tableHeader', [
    'name',
    'subject',
    'received',
    'subjectA',
    'subjectB',
  ]);

  protected choose(value: string): void {
    const mode = ADMIN_MODES.find(item => item === value);

    if (mode !== undefined) {
      this.mode.set(mode);
    }
  }
}
