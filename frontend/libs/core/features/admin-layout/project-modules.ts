import { type Type } from '@angular/core';
import { type CanMatchFn, type Route, type Routes } from '@angular/router';
import type { ProjectModuleApi } from '@basic/api';
import { type IconName } from '@basic/components';
import { type AdminLayoutMode } from '@basic/templates';

import {
  type AdminModuleDescriptor,
  type AdminModuleEntry,
  type DashboardTile,
  type StarterPage,
  settingsEntry,
} from './admin-modules';
import { adminPage } from './admin-page';
import { confirmLeave } from './leave-guard';

/** One admin page of a build-out's own module; the first page of a module is the one its menu entry opens. */
export interface ProjectAdminPage {
  /** Opt a static child page into the sidebar. Detail routes remain hidden. */
  readonly entry?: true;
  /** Empty for the first page, then for example ':id'. */
  readonly path: string;
  /** Key of the title in the project catalogue (`project.<name>.…`): heading, breadcrumb step and menu label. */
  readonly title: string;
  readonly layout: AdminLayoutMode;
  /** An action of the module (`project.<name>.<verb>`); the server refuses every other account as well. */
  readonly permission: string;
  readonly loadComponent: () => Promise<Type<unknown>>;
}

/**
 * The admin part of a build-out's own module (R-42-13), listed in `frontend/libs/project/admin/index.ts`. A build-out
 * writes this descriptor instead of routes, so no page can miss its module, its permission or its page mode, be loaded
 * eagerly or take an address of the starter.
 */
export interface ProjectModuleDescriptor {
  readonly services?: readonly string[];
  /** A boolean schema key published as availability by GET /api/project/<name>. */
  readonly publicRoute?: string;
  readonly settings?: {
    readonly schema: Readonly<
      Record<
        string,
        | readonly ['bool', boolean]
        | readonly ['int', number, number, number]
        | readonly ['enum', string, readonly string[]]
      >
    >;
    readonly title: string;
    readonly loadComponent: ProjectAdminPage['loadComponent'];
  };
  readonly dashboardTile?: DashboardTile & { readonly slot: 'overview' | 'messages' };
  /** Count beside the first page, loaded only with that page's permission. */
  readonly attention?: {
    readonly tone: 'info' | 'error';
    readonly load: (api: ProjectModuleApi) => Promise<number>;
  };
  /** The name in the module id `project_<name>`: a lowercase letter, then up to 23 lowercase letters or digits. */
  readonly name: string;
  readonly handbook?: string;
  readonly icon: IconName;
  readonly pages: readonly [ProjectAdminPage, ...ProjectAdminPage[]];
}

export type ProjectAdminModule = ProjectModuleDescriptor;

const ID_PREFIX = 'project_';
const NAME = /^[a-z][a-z0-9]{0,23}$/;
/**
 * The homes of build-out modules come after the starter's optional homes in the work slot (the starter's go up to 70),
 * in the order of the list; the platform entries of the foot stay last everywhere.
 */
const HOME_ORDER_BASE = 100;

/** The name of a project module (`services` of `project_services`); undefined for a module of the starter. */
export function projectModuleName(id: string): string | undefined {
  const name = id.startsWith(ID_PREFIX) ? id.slice(ID_PREFIX.length) : '';

  return NAME.test(name) ? name : undefined;
}

function problemOf(module: ProjectAdminModule, known: ReadonlySet<string>): string | undefined {
  if (!NAME.test(module.name))
    return 'its name is not a lowercase letter followed by letters or digits';
  if (known.has(module.name)) return 'its name is used twice';
  if (module.pages[0].path !== '') return 'its first page must have the path ""';

  if (module.settings && module.pages[0].permission !== `project.${module.name}.read`)
    return 'settings require the read action on the first page';
  const paths = new Set<string>();
  for (const page of module.pages) {
    if (!page.permission.startsWith(`project.${module.name}.`)) return 'foreign page permission';
    if (paths.has(page.path) || (module.settings && page.path === 'settings'))
      return 'duplicate path';
    if (page.entry && !/^[a-z][a-z0-9-]*$/.test(page.path)) return 'invalid navigation path';
    paths.add(page.path);
  }
  if (
    module.dashboardTile &&
    !module.dashboardTile.permission.startsWith(`project.${module.name}.`)
  )
    return 'foreign widget permission';
  if (
    module.publicRoute !== undefined &&
    module.settings?.schema[module.publicRoute]?.[0] !== 'bool'
  )
    return 'public availability must be a boolean setting';
  return undefined;
}

function settingsPage(module: ProjectModuleDescriptor): ProjectAdminPage | undefined {
  return (
    module.settings && {
      path: 'settings',
      layout: 'form',
      title: module.settings.title,
      permission: `project.${module.name}.read`,
      loadComponent: module.settings.loadComponent,
    }
  );
}

function routeOf(module: ProjectAdminModule): Route {
  const [entry, ...others] = module.pages;
  const settings = settingsPage(module);
  // Named entries win over a parameter such as :id.
  const children = [
    ...(settings ? [settings] : []),
    ...others.filter(page => page.entry),
    ...others.filter(page => !page.entry),
  ];

  return {
    path: `project/${module.name}`,
    data: adminPage({
      title: entry.title,
      layout: entry.layout,
      permission: entry.permission,
      module: ID_PREFIX + module.name,
    }),
    children: [
      { path: '', loadComponent: entry.loadComponent },
      ...children.map(page => ({
        path: page.path,
        loadComponent: page.loadComponent,
        data: adminPage({ title: page.title, layout: page.layout, permission: page.permission }),
      })),
    ],
  };
}

/**
 * The routes of the project modules for the admin frame. A descriptor that breaks the contract stops the admin at its
 * start, where the developer of the build-out sees it, instead of leaving a page ungated.
 */
export function projectAdminRoutes(modules: readonly ProjectAdminModule[]): Routes {
  const known = new Set<string>();

  return modules.map(module => {
    const problem = problemOf(module, known);

    if (problem !== undefined) {
      throw new Error(`Project module "${module.name}": ${problem}.`);
    }

    known.add(module.name);

    return routeOf(module);
  });
}

/** Legacy single links stay links until a module adds a subpage or settings. */
export function projectAdminHomes(
  modules: readonly ProjectModuleDescriptor[],
): AdminModuleDescriptor[] {
  return modules.map((descriptor, index): AdminModuleDescriptor => {
    const {
      name,
      icon,
      handbook,
      dashboardTile,
      attention,
      pages: [first, ...others],
    } = descriptor;
    const id = `project_${name}` as const;
    const root = `project/${name}`;
    const home = {
      id,
      icon,
      handbook,
      dashboardTile,
      permission: first.permission,
      label: first.title,
      slot: 'work' as const,
      order: HOME_ORDER_BASE + index,
      module: id,
      ...(attention
        ? {
            refreshPrefix: 'project',
            attention: { ...attention, kind: id, module: id, permission: first.permission },
          }
        : {}),
    };
    const opens: AdminModuleEntry = {
      title: first.title,
      route: '/' + root,
      permission: first.permission,
      ...(attention ? { count: id } : {}),
    };
    const entries: AdminModuleEntry[] = others
      .filter(page => page.entry)
      .map(page => ({
        title: page.title,
        route: `/${root}/${page.path}`,
        permission: page.permission,
      }));
    const page = settingsPage(descriptor);
    const settings = page && {
      path: root + '/settings',
      permission: page.permission,
      title: page.title,
    };
    if (settings) entries.push(settingsEntry(id, settings));
    return entries.length
      ? { ...home, settings, entries: [opens, ...entries] }
      : { ...home, opens };
  });
}

/** What a project module tells the Modules page and the frame, below `project.<name>.` in the project catalogue. */
export const PROJECT_MODULE_TEXTS = [
  'name',
  'purpose',
  'facts.website',
  'facts.admin',
  'facts.mail',
  'facts.data',
] as const;

function textAt(catalogue: unknown, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (node, part) =>
        typeof node === 'object' && node !== null
          ? (node as Record<string, unknown>)[part]
          : undefined,
      catalogue,
    );
}

/**
 * The keys a catalogue of project texts (`libs/project/i18n/<lang>/admin.json`) lacks for the given modules: the
 * texts of the Modules page and every page title. The spec beside the descriptors asserts that none is missing.
 */
export function missingProjectTexts(
  modules: readonly ProjectAdminModule[],
  catalogue: unknown,
): string[] {
  return modules.flatMap(module => {
    const fixed = PROJECT_MODULE_TEXTS.map(key => `${module.name}.${key}`);
    const titles = module.pages.map(page => page.title.replace(/^project\./, ''));

    if (module.settings) titles.push(module.settings.title.replace(/^project\./, ''));
    if (module.attention) titles.push(module.name + '.attention');
    return [...fixed, ...titles].filter(key => {
      const text = textAt(catalogue, key);

      return typeof text !== 'string' || text.trim() === '';
    });
  });
}

/** Children inherit their parent's gate. Keep the existing route data and leave guards. */
export function starterAdminRoutes(
  homes: readonly AdminModuleDescriptor[],
  movedSettings: CanMatchFn,
): Routes {
  function routeOfPage(page: StarterPage, module?: string): Route {
    const {
      path,
      pathMatch,
      loadComponent,
      children,
      confirmLeave: dirty,
      movedSettings: moved,
      lists,
      ...metadata
    } = page;
    const route: Route = { path };
    if (pathMatch) route.pathMatch = pathMatch;
    if (loadComponent) route.loadComponent = loadComponent;
    if (dirty) route.canDeactivate = [confirmLeave];
    if (moved) route.canMatch = [movedSettings];
    if (metadata.title && metadata.layout) {
      route.data = adminPage({
        ...metadata,
        title: metadata.title,
        layout: metadata.layout,
        module,
      });
      if (lists) route.data['lists'] = true;
    }
    if (children) route.children = children.map(child => routeOfPage(child));
    return route;
  }
  return homes.flatMap(home => home.pages?.map(page => routeOfPage(page, home.module)) ?? []);
}
