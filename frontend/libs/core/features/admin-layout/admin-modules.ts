import {
  InjectionToken,
  type InputSignal,
  type ModelSignal,
  type Signal,
  type Type,
} from '@angular/core';
import type { CanMatchFn, Route, Routes } from '@angular/router';
import type { AdminNavigationApi, PAGES_EDITOR, ProjectModuleApi } from '@basic/api';
import type { IconName } from '@basic/components';
import type { pageSegments } from '@basic/i18n';

import { MODULE_HOMES } from '../../module-homes.ts';

import type { AdminNavCount } from './admin-nav-count';
import type { AdminPage, adminPage } from './admin-page';
import type { confirmLeave } from './leave-guard';

/** What a count beside an entry counts; the frame loads the number only for an account that may read it. */
export type AdminNavBadgeKind =
  | 'contactNew'
  | 'outboxFailed'
  | 'commentsPending'
  | `project_${string}`;

/** The tone of a count: `error` for what failed, `info` for what is new or waiting (spec 4.2). */
export type AdminCountTone = 'info' | 'error';

/** The two slots of the sidebar: daily work on top, the platform entries after a rule at the foot. No headings. */
export type AdminNavSlot = 'work' | 'foot';

/** A further address that belongs to an entry; its query parameters must equal the ones of the address. */
export interface AdminAddress {
  readonly route: string;
  readonly query?: Readonly<Record<string, string>>;
}

/**
 * One screen of a module in the sidebar: its label, address, the action it needs and the count it shows. The
 * address is the address of the route; the route itself declares title, layout, permission and module for the guards
 * and the heading (`adminPage`).
 */
export interface AdminModuleEntry {
  readonly requiresModule?: string;
  /** Key of the label in the `admin` namespace. */
  readonly title: string;
  /** Router address of the screen, for example `/email/outbox`. */
  readonly route: string;
  /**
   * Query parameters that tell this entry from its neighbours on the same address (`kind=post`); an absent parameter
   * equals the empty value, so `{ view: '' }` is the entry that shows when no view is chosen.
   */
  readonly query?: Readonly<Record<string, string>>;
  /** Action of the permission catalog the screen needs; without it every signed-in person sees the entry. */
  readonly permission?: string;
  readonly alternativePermissions?: readonly string[];
  /** The neutral action of the same screen while the v4 content model is enabled. */
  readonly permissionV4?: string;
  /** The entry shows only in this content model; without it, in both. */
  readonly contentModel?: 'v3' | 'v4';
  /** The entry shows only while this module is on. */
  readonly module?: string;
  /** The count the entry shows beside its label. */
  readonly count?: AdminNavBadgeKind;
  /** Key of an accessible name that differs from the title (two entries with the same visible label). */
  readonly accessibleTitle?: string;
  /**
   * Further addresses that belong to this entry: the page there marks the entry `aria-current` and gives the
   * breadcrumb step, as the page of the entry itself does (`/content/tags` belongs to Posts).
   */
  readonly also?: readonly AdminAddress[];
  /** The entry is the settings of its module: the navigation orders it last in its home. */
  readonly settings?: true;
}

export type KpiKind = 'content' | 'media' | 'outbox' | 'mail';

export interface DashboardTile {
  /** Translated stat labels reserve the same wrapping while the component loads. */
  readonly loadingLabels?: readonly string[];
  readonly permission: string;
  readonly slot: 'messages' | 'mail' | 'overview';
  /** Dashboard order can differ from sidebar order. */
  readonly order: number;
  /** A supplement never opens an otherwise empty dashboard. */
  readonly supplemental?: boolean;
  readonly loadComponent: () => Promise<Type<unknown>>;
}

export interface ModulePolicy {
  readonly requiresContentModel?: 'v4';
  readonly retained?: { read: string; grant?: string };
  readonly privacy?: string;
  readonly noMail?: boolean;
  readonly enquiries?: boolean;
  readonly deletionRequiresPassword?: boolean;
  readonly cascade?: string;
  readonly noErase?: boolean;
}

export interface PaletteSearch {
  readonly privateHit?: boolean;
  readonly fallback?: boolean;
  readonly scope?: string;
  readonly parameterV4?: 'search';
  readonly group: string;
  readonly provider: string;
  /** A visible navigation entry supplies the read, module and content model checks. */
  readonly list: string;
  readonly parameter: 'q' | 'search' | 'private';
}

export interface PaletteAction {
  readonly label: string;
  readonly icon: IconName;
  readonly permission: string;
  readonly route: string;
  readonly list: string;
  readonly model?: 'v3' | 'v4';
  readonly external?: {
    page: Parameters<typeof pageSegments>[0];
    fragment: string;
  };
}

export interface PostSettingsPanel {
  readonly post: InputSignal<string | null>;
  readonly open: ModelSignal<boolean>;
  readonly disabled: InputSignal<boolean>;
}

/**
 * A module's home in the sidebar (module concept, increment 2): one button that opens its entries, or, for a home
 * without entries, a link that opens its page directly. Generalised from `ProjectAdminModule`; later settings,
 * attention and widgets of a module join here.
 */
export interface AdminModuleBase {
  /** A parent route permission applies to all its child entries. */
  readonly permission?: string;
  readonly loadPostSettings?: () => Promise<Type<PostSettingsPanel>>;
  readonly handbook?: string;
  readonly manifestId?: string;
  readonly nested?: {
    handbook: string;
    entry: AdminModuleEntry;
    routeSlot: RouteSlot;
    id: string;
    settings: ModuleSettings;
    platformPages: NonNullable<AdminModuleBase['platformPages']>;
    policy: ModulePolicy;
  };
  readonly policy?: ModulePolicy;
  /**
   * Modules of this context that have no home of their own: no entry, no page, no settings, only a card on the
   * Modules page. Each id gets the policy its card and its switch need.
   */
  readonly parts?: Readonly<Record<string, ModulePolicy & { readonly handbook?: string }>>;
  readonly fixedSettings?: { path: string; permission: string; title?: string; delivery?: boolean };
  readonly cardSettings?: string;
  readonly refreshPrefix?: string;
  readonly attention?: Omit<AdminNavCount, 'load'> & {
    load(api: ProjectModuleApi): Promise<number>;
  };
  readonly dashboardTile?: DashboardTile;
  readonly kpi?: Partial<Record<KpiKind, string>>;
  readonly routeSlot?: RouteSlot;
  readonly platformPages?: (bindings: PlatformBindings) => Routes;
  readonly paletteFields?: boolean;
  readonly operatorField?: string;
  readonly pages?: readonly (StarterPage &
    Required<Pick<AdminPage, 'title' | 'layout' | 'permission'>>)[];
  readonly settings?: ModuleSettings;
  readonly search?: readonly PaletteSearch[];
  readonly actions?: readonly PaletteAction[];
  readonly fields?: readonly {
    route: string;
    /** Id of the section that holds the fields; the search opens the page there. */
    fragment?: string;
    permission: string;
    labels: readonly string[];
    module?: string;
  }[];
  /** Stable id; the open state of the home is remembered under it. */
  readonly id: string;
  /** Key of the name of the home in the `admin` namespace. */
  readonly label: string;
  readonly icon: IconName;
  readonly slot: AdminNavSlot;
  /** The place among the homes of its slot, ascending. */
  readonly order: number;
  /** The home exists only while this module is on: a module that is off leaves no trace. */
  readonly module?: string;
}

/** A home that opens its entries: at least one. */
export interface AdminModuleWithEntries extends AdminModuleBase {
  readonly entries: readonly [AdminModuleEntry, ...AdminModuleEntry[]];
  readonly opens?: never;
}

/** A home without entries: a link that opens its page directly. */
export interface AdminModuleWithPage extends AdminModuleBase {
  readonly opens: AdminModuleEntry;
  readonly entries?: never;
}

/** `entries` or `opens`, never both and never neither: the type refuses a descriptor that would show wrongly. */
export type AdminModuleDescriptor = AdminModuleWithEntries | AdminModuleWithPage;

/**
 * The descriptors of the build-out's own modules (adapted from `PROJECT_ADMIN_MODULES`, see `project-modules.ts`);
 * the admin app provides them. Core code never imports the project library.
 */
export const PROJECT_ADMIN_HOMES = new InjectionToken<readonly AdminModuleDescriptor[]>(
  'PROJECT_ADMIN_HOMES',
  { providedIn: 'root', factory: () => [] },
);

export const HIDDEN_CHAPTERS = new InjectionToken<Signal<ReadonlySet<string>>>('HIDDEN_CHAPTERS');

export interface ModuleSettings {
  readonly requiresModule?: string;
  readonly path: string;
  readonly title: string;
  readonly permission: string;
  readonly alternativePermissions?: readonly string[];
  readonly contentModel?: 'v4';
}

// Empty-path children inherit page metadata. Every top-level page declares its own.
export type StarterPage = Partial<AdminPage> & {
  readonly path: string;
  readonly pathMatch?: 'full';
  readonly confirmLeave?: true;
  readonly movedSettings?: true;
  readonly lists?: true;
} & (
    | { readonly loadComponent: NonNullable<Route['loadComponent']>; readonly children?: never }
    | { readonly children: readonly StarterPage[]; readonly loadComponent?: never }
  );

/** Every module calls its settings "Settings"; a platform module has no switch, so its entry has no `module`. */
export function settingsEntry(
  module: string | undefined,
  settings: ModuleSettings,
): AdminModuleEntry {
  return {
    module,
    requiresModule: settings.requiresModule,
    contentModel: settings.contentModel,
    route: '/' + settings.path,
    permission: settings.permission,
    alternativePermissions: settings.alternativePermissions,
    settings: true,
    title: 'admin.nav.settings',
    accessibleTitle: settings.title,
  };
}

export const MODULE_SETTINGS: Record<string, ModuleSettings> = Object.fromEntries(
  MODULE_HOMES.map(home => home.nested ?? home).flatMap(({ id, settings }) =>
    settings ? [[id, settings]] : [],
  ),
);

export function policyFor(id: string): ModulePolicy | undefined {
  const home = MODULE_HOMES.find(home => home.module === id || home.nested?.id === id);
  if (home) return home.nested?.policy ?? home.policy;
  const parts: readonly AdminModuleBase[] = MODULE_HOMES;
  return parts.map(owner => owner.parts?.[id]).find(policy => policy !== undefined);
}

const platform: readonly AdminModuleDescriptor[] = [
  {
    id: 'dashboard',
    handbook: 'dashboard',
    label: 'admin.nav.dashboard',
    icon: 'dashboard',
    slot: 'work',
    order: 10,
    opens: { title: 'admin.nav.dashboard', route: '/' },
  },
  {
    id: 'modules',
    label: 'admin.nav.modules',
    icon: 'grid_view',
    slot: 'foot',
    order: 40,
    opens: { title: 'admin.nav.modules', route: '/modules', permission: 'modules.read' },
  },
];

export const STARTER_ADMIN_MODULES: readonly AdminModuleDescriptor[] = [
  ...platform,
  ...MODULE_HOMES.map((home): AdminModuleDescriptor => {
    if (home.nested && home.entries)
      return {
        ...home,
        entries: [...home.entries, settingsEntry(home.nested.id, home.nested.settings)],
      };
    if (!home.settings || !home.entries) return home;
    return { ...home, entries: [...home.entries, settingsEntry(home.module, home.settings)] };
  }),
].sort((a, b) => (a.slot === b.slot ? a.order - b.order : a.slot === 'work' ? -1 : 1));

/** The app supplies project renderers lazily and keeps runtime imports out of the registry. */
export type RouteSlot =
  | 'beforeLegacy'
  | 'beforeStructureRedirects'
  | 'beforeNavigationRedirect'
  | 'beforeModules'
  | 'afterModules';
export interface PlatformBindings {
  adminPage: typeof adminPage;
  confirmLeave: typeof confirmLeave;
  PAGES_EDITOR: typeof PAGES_EDITOR;
  AdminNavigationApi: typeof AdminNavigationApi;
  contentV4: CanMatchFn;
  listByKind: CanMatchFn;
  movedSettings: CanMatchFn;
  canCreate: (kind: 'page' | 'content') => CanMatchFn;
  legacy: (path: string, destination: string) => Route;
  adminRedirect: (destination: string) => CanMatchFn;
  editorial: () => Promise<Record<'LIST_ROUTES' | 'PAGE_ROUTES' | 'CONTENT_ROUTES', Routes>>;
  editor: () => Promise<{ PAGE_EDITOR_ROUTES: Routes }>;
}
