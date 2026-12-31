import type { ActivatedRouteSnapshot, Data, Route } from '@angular/router';
import type { IconName } from '@basic/components';
import type { AdminLayoutMode } from '@basic/templates';

import {
  type AdminAddress,
  type AdminModuleDescriptor,
  type AdminModuleEntry,
  type AdminNavBadgeKind,
  type AdminNavSlot,
} from './admin-modules';

export type { AdminNavBadgeKind } from './admin-modules';

/**
 * What a child route of the admin layout tells the layout about its page: title, layout, permission and module, for
 * the guards and the heading (R-32-01, R-32-32). The sidebar is not built from it: it is built from the module
 * descriptors (`admin-modules.ts`). A page registers by putting `data: adminPage({...})` on its route in
 * `apps/admin/src/app/app.routes.ts`.
 */
export interface AdminPage {
  /** Lists and the dashboard use the app bar title alone below lg. */
  readonly list?: boolean;
  readonly handbook?: string;
  readonly hideHelp?: boolean;
  /** Key of the page title in the `admin` namespace: the heading and the breadcrumb step. */
  readonly title: string;
  /** The layout mode of the page: its width in the frame; every page declares one. */
  readonly layout: AdminLayoutMode;
  /** Action of the permission catalog the page needs; without it every signed-in person sees the page. */
  readonly permission?: string;
  readonly alternativePermissions?: readonly string[];
  /** The neutral action of the same screen while the v4 model is enabled. */
  readonly permissionV4?: string;
  /** A page of the other content model never opens. */
  readonly contentModel?: 'v4';
  /** Optional module owning the page and its children. */
  readonly module?: string;
  readonly requiresModule?: string;
  readonly namedDetail?: boolean;
  /** `false`: nothing of this page is retained while its module is off, whatever the module's policy says. */
  readonly retained?: false;
}

/** One entry of the sidebar the account may see. */
export interface AdminNavEntry {
  readonly title: string;
  readonly href: string;
  readonly query?: Readonly<Record<string, string>>;
  readonly badge?: AdminNavBadgeKind;
  readonly accessibleTitle?: string;
  readonly also?: readonly AdminAddress[];
  readonly settings?: true;
}

/** One home of the sidebar with the entries the account may see; a home without entries opens `opens`. */
export interface AdminHome {
  readonly id: string;
  readonly title: string;
  readonly icon: IconName;
  readonly slot: AdminNavSlot;
  readonly entries: readonly AdminNavEntry[];
  readonly opens?: AdminNavEntry;
}

export interface AdminCrumb {
  readonly title: string;
  /** Absent for a step that is only a label: the home of the navigation. */
  readonly href?: string;
  /** The query parameters of the step, apart from its path: never part of `href`, the router would encode them. */
  readonly query?: Readonly<Record<string, string>>;
}

const KEY = 'adminPage';

/** Route `data` that registers a page with the layout. */
export function adminPage(page: AdminPage): Data {
  return { [KEY]: page, module: page.module };
}

/** The page a route declares itself; inherited `data` of empty-path children does not count. */
export function pageOf(route: Route | null | undefined): AdminPage | undefined {
  return route?.data?.[KEY] as AdminPage | undefined;
}

/** The query parameters of an entry that differ from the empty value, as the router takes them; none: undefined. */
export function queryOf(
  entry: Pick<AdminNavEntry, 'query'>,
): Readonly<Record<string, string>> | undefined {
  const pairs = Object.entries(entry.query ?? {}).filter(([, value]) => value !== '');

  return pairs.length === 0 ? undefined : Object.fromEntries(pairs);
}

/**
 * The sidebar for an account: the homes of the descriptors in their slot and order, with the entries the account may
 * see. An entry needs its permission (the neutral one in the v4 model), its content model and its module; a home needs
 * its module and at least one entry, or the page it opens. A module that is off leaves no entry.
 */
export function navigationOf(
  modules: readonly AdminModuleDescriptor[],
  can: (permission: string | undefined) => boolean,
  active: (module: string | undefined) => boolean = module => module === undefined,
  contentV4 = false,
): AdminHome[] {
  const shown = (entry: AdminModuleEntry): boolean =>
    (entry.contentModel === undefined || (entry.contentModel === 'v4') === contentV4) &&
    (can(contentV4 ? (entry.permissionV4 ?? entry.permission) : entry.permission) ||
      entry.alternativePermissions?.some(can) === true) &&
    active(entry.module) &&
    (!entry.requiresModule || active(entry.requiresModule));
  const toEntry = (entry: AdminModuleEntry): AdminNavEntry => ({
    title: entry.title,
    href: entry.route,
    ...(entry.query === undefined ? {} : { query: entry.query }),
    ...(entry.count === undefined ? {} : { badge: entry.count }),
    ...(entry.accessibleTitle === undefined ? {} : { accessibleTitle: entry.accessibleTitle }),
    ...(entry.also === undefined ? {} : { also: entry.also }),
    ...(entry.settings === undefined ? {} : { settings: true as const }),
  });
  // the settings entry of a module comes last in its home, the other entries keep their order
  const settingsLast = (entries: readonly AdminNavEntry[]): AdminNavEntry[] => [
    ...entries.filter(entry => entry.settings !== true),
    ...entries.filter(entry => entry.settings === true),
  ];
  const slotOrder: Record<AdminNavSlot, number> = { work: 0, foot: 1 };

  return [...modules]
    .sort((a, b) => slotOrder[a.slot] - slotOrder[b.slot] || a.order - b.order)
    .flatMap(({ id, label, icon, slot, module, permission, entries, opens }): AdminHome[] => {
      if (!active(module) || (permission && !can(permission))) return [];

      const visible = settingsLast((entries ?? []).filter(shown).map(toEntry));
      const home: AdminHome = { id, title: label, icon, slot, entries: visible };

      if (opens !== undefined) {
        return shown(opens) ? [{ ...home, opens: toEntry(opens) }] : [];
      }

      return visible.length > 0 ? [home] : [];
    });
}

/** Use the same permission, content model and module decisions as the sidebar. */
export function hiddenChapters(
  descriptors: readonly AdminModuleDescriptor[],
  homes: readonly AdminHome[],
  active: (module: string) => boolean,
): ReadonlySet<string> {
  const hidden = new Set<string>();
  for (const { id, handbook, nested, parts } of descriptors) {
    const home = homes.find(item => item.id === id);
    if (handbook && !home) hidden.add(handbook);
    for (const [module, part] of Object.entries(parts ?? {})) {
      if (part.handbook && (!home || !active(module))) hidden.add(part.handbook);
    }
    if (
      nested &&
      !home?.entries.some(
        entry => entry.href === nested.entry.route || entry.href === '/' + nested.settings.path,
      )
    )
      hidden.add(nested.handbook);
  }
  return hidden;
}

/** The entries of a navigation, a page of a home without entries included, in display order. */
export function entriesOf(homes: readonly AdminHome[]): AdminNavEntry[] {
  return homes.flatMap(home => (home.opens === undefined ? [...home.entries] : [home.opens]));
}

/** What the address of the active page selects in the sidebar: its home and, when one fits, its entry. */
export interface AdminNavCurrent {
  readonly home?: AdminHome;
  readonly entry?: AdminNavEntry;
}

function pathMatches(path: string, base: string): boolean {
  return base === '/' ? path === '/' : path === base || path.startsWith(`${base}/`);
}

/**
 * The home and the entry an address belongs to. An entry fits when the address is its address or below it and each of
 * its query parameters equals the one of the address (an absent one equals the empty value), or when the address is
 * one of the further addresses the entry names (`also`); the longest address wins, then the entry with more
 * parameters. `facts` are values a loaded page knows about itself and that count like query parameters: the editor of
 * a post says `kind=post`, so `/content/42` marks Posts; before it has loaded, the address selects the home and no
 * entry, never a wrong one.
 */
export function currentOf(
  homes: readonly AdminHome[],
  url: string,
  facts: Readonly<Record<string, string>> = {},
): AdminNavCurrent {
  const [path = '', query = ''] = url.split('#')[0]?.split('?') ?? [];
  const params = new URLSearchParams(query);
  const valueOf = (key: string): string => params.get(key) ?? facts[key] ?? '';
  const fits = (address: AdminAddress): boolean =>
    pathMatches(path, address.route) &&
    Object.entries(address.query ?? {}).every(([key, value]) => valueOf(key) === value);
  const candidates = homes.flatMap(home =>
    (home.opens === undefined ? home.entries : [home.opens]).flatMap(entry =>
      [{ route: entry.href, query: entry.query }, ...(entry.also ?? [])].map(address => ({
        home,
        entry,
        address,
      })),
    ),
  );
  const rank = ({ address }: (typeof candidates)[number]): number =>
    address.route.length * 100 + Object.keys(address.query ?? {}).length;
  const best = candidates
    .filter(({ address }) => fits(address))
    .sort((a, b) => rank(b) - rank(a))[0];
  const near = homes.find(home =>
    (home.opens === undefined ? home.entries : [home.opens]).some(
      entry =>
        pathMatches(path, entry.href) ||
        entry.also?.some(address => pathMatches(path, address.route)),
    ),
  );

  return best ?? (near === undefined ? {} : { home: near });
}

/**
 * The trail starts at the layout's empty-path child and follows each route that declares a page on the active branch.
 * For example, `Dashboard › Contact › Contact requests › Detail`. The start page appears only once when active.
 * When the address selects an entry of a home, the home is the plain step before it and the entry names its own step
 * (the descriptor decides the label, the route only the address and the pages below it).
 */
export function crumbsOf(
  root: ActivatedRouteSnapshot,
  home: Route | undefined,
  current: AdminNavCurrent = {},
): AdminCrumb[] {
  const crumbs: AdminCrumb[] = [];
  let first: AdminPage | undefined;

  for (let node: ActivatedRouteSnapshot | null = root; node !== null; node = node.firstChild) {
    const page = pageOf(node.routeConfig);

    if (page !== undefined) {
      first ??= page;

      const path = node.pathFromRoot.flatMap(step => step.url.map(segment => segment.path));
      const href = `/${path.join('/')}`;

      // The shared editor still lives below /content. Its loaded kind supplies the list step.
      if (href === '/content' && current.entry?.also?.some(address => address.route === href)) {
        crumbs.push({ title: current.entry.title, href: current.entry.href });
        continue;
      }
      const own = current.entry?.href === href;

      const query = own ? queryOf(current.entry) : undefined;

      crumbs.push({
        title: own ? (current.entry.accessibleTitle ?? current.entry.title) : page.title,
        href,
        ...(query === undefined ? {} : { query }),
      });
    }
  }

  const entryAt = crumbs.findIndex(crumb => crumb.href === current.entry?.href);

  // A page of its own below an entry (the editor of a Page) is no child of the entry's route: it still carries the
  // steps home and entry before itself.
  const at = entryAt >= 0 || current.entry === undefined ? entryAt : Math.max(crumbs.length - 1, 0);

  if (current.entry !== undefined && entryAt < 0 && crumbs.length > 0) {
    const query = queryOf(current.entry);

    crumbs.splice(at, 0, {
      title: current.entry.title,
      href: current.entry.href,
      ...(query === undefined ? {} : { query }),
    });
  }

  if (current.home !== undefined && current.home.opens === undefined && at >= 0) {
    crumbs.splice(at, 0, { title: current.home.title });
  }

  const start = pageOf(home);

  return start !== undefined && first !== start
    ? [{ title: start.title, href: '/' }, ...crumbs]
    : crumbs;
}

/**
 * The layout mode of the active page: the one the deepest route of the active branch declares. No mode by accident
 * (issue 560): a branch without a page leaves it unset, and the layout measurement fails on such a page.
 */
export function layoutOf(root: ActivatedRouteSnapshot): AdminLayoutMode | undefined {
  return activePageOf(root)?.layout;
}

export function activePageOf(root: ActivatedRouteSnapshot): AdminPage | undefined {
  let active: AdminPage | undefined;

  for (let node: ActivatedRouteSnapshot | null = root; node !== null; node = node.firstChild) {
    active = pageOf(node.routeConfig) ?? active;
  }

  return active;
}
