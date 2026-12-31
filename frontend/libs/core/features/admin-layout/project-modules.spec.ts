import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ModuleState, ProjectModuleApi } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';

import { DashboardTiles } from '../admin-dashboard/dashboard-tile';

import { PROJECT_ADMIN_HOMES, STARTER_ADMIN_MODULES } from './admin-modules';
import { AdminNavBadges } from './admin-nav-badges';
import { entriesOf, navigationOf, pageOf } from './admin-page';
import {
  missingProjectTexts,
  type ProjectAdminModule,
  type ProjectAdminPage,
  projectAdminHomes,
  projectAdminRoutes,
  projectModuleName,
  starterAdminRoutes,
} from './project-modules';

@Component({ selector: 'bx-project-probe', template: '' })
class ProbePage {}

function page(path: string, permission = 'project.services.read'): ProjectAdminPage {
  return {
    path,
    title: path === '' ? 'project.services.title' : 'project.services.detail',
    layout: 'workspace',
    permission,
    loadComponent: () => Promise.resolve(ProbePage),
  };
}

const SERVICES: ProjectAdminModule = {
  name: 'services',
  icon: 'view_list',
  pages: [page(''), page(':id')],
};

it('generates lazy starter routes without losing settings precedence or the legacy guard', () => {
  const moved = (): boolean => true;
  const routes = starterAdminRoutes(STARTER_ADMIN_MODULES, moved);
  const paths = routes.map(route => route.path);
  expect(paths).toContain('customers/settings');
  expect(paths.indexOf('customers/settings')).toBeLessThan(paths.indexOf('customers/:id'));
  expect(routes.find(route => route.path === 'email/settings')?.canMatch).toEqual([moved]);
  expect(routes.find(route => route.path === 'newsletter/lists')?.data?.['lists']).toBe(true);
  for (const route of routes) {
    expect(route.component).toBeUndefined();
    for (const leaf of route.children ?? [route])
      expect(leaf.loadComponent).toEqual(expect.any(Function));
  }
});

describe('projectAdminRoutes', () => {
  it('gives every page of a module its address, permission, page mode and the module that gates it', () => {
    const [route] = projectAdminRoutes([SERVICES]);

    expect(route?.path).toBe('project/services');
    expect(pageOf(route)).toEqual(
      expect.objectContaining({
        title: 'project.services.title',
        layout: 'workspace',
        permission: 'project.services.read',
        module: 'project_services',
      }),
    );
    expect(route?.children?.map(child => child.path)).toEqual(['', ':id']);
    expect(pageOf(route?.children?.[1])).toEqual(
      expect.objectContaining({ title: 'project.services.detail', layout: 'workspace' }),
    );
    expect(route?.children?.every(child => child.component === undefined)).toBe(true);
  });

  it('shows the home only while the module is on, after the starter homes of the work slot, in list order', () => {
    const fleet: ProjectAdminModule = {
      name: 'fleet',
      icon: 'group',
      pages: [page('', 'project.fleet.read')],
    };
    const modules = TestBed.inject(ModuleState);
    const hrefs = (): string[] =>
      entriesOf(
        navigationOf(
          [...STARTER_ADMIN_MODULES, ...projectAdminHomes([SERVICES, fleet])],
          () => true,
          module => modules.active(module),
        ),
      ).map(entry => entry.href);
    const projectHrefs = (): string[] => hrefs().filter(href => href.startsWith('/project/'));

    modules.adopt(['newsletter']);
    expect(projectHrefs()).toEqual([]);

    // The customer directory is active without the customer area, so its settings stay hidden.
    modules.adopt([
      'contact',
      'newsletter',
      'blog',
      'customers',
      'project_fleet',
      'project_services',
    ]);
    expect(projectHrefs()).toEqual(['/project/services', '/project/fleet']);
    // the whole sidebar, in order, written out by hand: work slot (starter homes, then the build-out homes in list
    // order), then the foot slot
    expect(hrefs()).toEqual([
      '/',
      '/content/pages',
      '/content/posts',
      '/content/structure',
      '/content/blog-settings',
      '/media',
      '/contact/requests',
      '/contact/settings',
      '/newsletter/subscribers',
      '/newsletter/lists',
      '/newsletter/subscribers',
      '/newsletter/campaigns',
      '/newsletter/settings',
      '/customers',
      '/project/services',
      '/project/fleet',
      '/email/outbox',
      '/email/delivery',
      '/email/settings',
      '/users',
      '/settings',
      '/settings/website',
      '/settings/design',
      '/settings/legal',
      '/settings/form-protection',
      '/settings/security',
      '/modules',
    ]);
  });

  it('opens the first page of a home without entries, labelled with the title of that page', () => {
    const [home] = projectAdminHomes([SERVICES]);

    expect(home).toMatchObject({
      id: 'project_services',
      label: 'project.services.title',
      slot: 'work',
      opens: { route: '/project/services', permission: 'project.services.read' },
    });
    // a valid descriptor of the union: a page and no entries
    expect(home?.entries).toBeUndefined();
  });

  it.each([
    ['a name with a separator', { ...SERVICES, name: 'my_services' }],
    ['a name used twice', SERVICES],
    ['a first page with an address', { ...SERVICES, name: 'fleet', pages: [page(':id')] }],
    [
      'a permission of the starter',
      { ...SERVICES, name: 'fleet', pages: [page('', 'users.read')] },
    ],
    ['a permission of another module', { ...SERVICES, name: 'fleet', pages: [page('')] }],
  ] as const)('refuses %s', (_case, broken) => {
    expect(() => projectAdminRoutes([SERVICES, broken])).toThrow(/^Project module "/);
  });
});

describe('project module names', () => {
  it('reads the name from the id of a project module only', () => {
    expect(projectModuleName('project_services')).toBe('services');
    expect(projectModuleName('newsletter')).toBeUndefined();
    expect(projectModuleName('project_My-Services')).toBeUndefined();
  });
});

describe('missingProjectTexts', () => {
  const complete = {
    services: {
      name: 'Services',
      title: 'Services',
      detail: 'Service',
      purpose: 'The services the agency runs.',
      facts: {
        website: 'Nothing.',
        admin: 'The page Services.',
        mail: 'No e-mails.',
        data: 'None.',
      },
    },
  };

  it('accepts a catalogue with the texts of the Modules page and every page title', () => {
    expect(missingProjectTexts([SERVICES], complete)).toEqual([]);
  });

  it('names every text that is absent or empty', () => {
    const partial = {
      services: { ...complete.services, purpose: ' ', facts: { website: 'Nothing.' } },
    };

    expect(missingProjectTexts([SERVICES], partial)).toEqual([
      'services.purpose',
      'services.facts.admin',
      'services.facts.mail',
      'services.facts.data',
    ]);
    expect(missingProjectTexts([SERVICES], {})).toHaveLength(8);
  });
});

describe('project module contributions', () => {
  const descriptor: ProjectAdminModule = {
    ...SERVICES,
    pages: [page(''), page(':id'), { ...page('list', 'project.services.list'), entry: true }],
    services: ['calendar'],
    publicRoute: 'open',
    settings: {
      schema: { open: ['bool', false] },
      title: 'project.services.settings',
      loadComponent: page('').loadComponent,
    },
  };

  it('orders static entries before details and settings last in the permitted menu', () => {
    const homes = projectAdminHomes([descriptor]);
    const [route] = projectAdminRoutes([descriptor]);
    expect(route?.children?.map(child => child.path)).toEqual(['', 'settings', 'list', ':id']);
    expect(pageOf(route?.children?.[1])).toMatchObject({
      layout: 'form',
      permission: 'project.services.read',
    });
    expect(
      entriesOf(
        navigationOf(
          homes,
          () => true,
          () => true,
        ),
      ).map(item => item.href),
    ).toEqual(['/project/services', '/project/services/list', '/project/services/settings']);
    expect(
      navigationOf(
        homes,
        action => action === 'project.services.list',
        () => true,
      ),
    ).toEqual([]);
    expect(
      navigationOf(
        homes,
        () => true,
        () => false,
      ),
    ).toEqual([]);
    expect(
      navigationOf(
        homes,
        action => action === 'project.services.read',
        () => true,
      )[0]?.entries.at(-1),
    ).toMatchObject({ settings: true, title: 'admin.nav.settings' });
    expect(missingProjectTexts([descriptor], {})).toContain('services.settings');
  });

  it('rejects a shadowed settings page, foreign widget permission and private public key', () => {
    expect(() =>
      projectAdminRoutes([{ ...descriptor, pages: [page(''), page('settings')] }]),
    ).toThrow('duplicate path');
    expect(() => projectAdminRoutes([{ ...descriptor, publicRoute: 'private' }])).toThrow(
      'boolean',
    );
    expect(() =>
      projectAdminRoutes([
        {
          ...descriptor,
          dashboardTile: {
            slot: 'overview',
            order: 1,
            permission: 'users.read',
            loadComponent: page('').loadComponent,
          },
        },
      ]),
    ).toThrow('foreign');
  });

  it('loads the count and widget only while permitted and drops both after switch off', async () => {
    let allowed = false;
    const load = jest.fn(() => Promise.resolve(2));
    const widget = jest.fn(() => Promise.resolve(ProbePage));
    const homes = projectAdminHomes([
      {
        ...descriptor,
        attention: { tone: 'info', load },
        dashboardTile: {
          slot: 'overview',
          order: 1,
          permission: 'project.services.read',
          loadComponent: widget,
        },
      },
    ]);
    TestBed.configureTestingModule({
      providers: [
        DashboardTiles,
        { provide: PROJECT_ADMIN_HOMES, useValue: homes },
        { provide: ProjectModuleApi, useValue: {} },
        {
          provide: AdminSession,
          useValue: {
            me: () => null,
            can: (action: string) => allowed && action === 'project.services.read',
          },
        },
      ],
    });
    const modules = TestBed.inject(ModuleState);
    const badges = TestBed.inject(AdminNavBadges);
    const tiles = TestBed.inject(DashboardTiles);
    modules.adopt(['project_services']);
    TestBed.tick();
    await badges.refresh(true);
    expect(load).not.toHaveBeenCalled();
    expect(widget).not.toHaveBeenCalled();
    allowed = true;
    modules.adopt(['project_services']);
    TestBed.tick();
    await badges.refresh(true);
    expect(badges.counts()).toEqual({ project_services: 2 });
    expect(tiles.visible()).toHaveLength(1);
    expect(widget).toHaveBeenCalledTimes(1);
    modules.adopt([]);
    TestBed.tick();
    await badges.refresh(true);
    expect(tiles.visible()).toEqual([]);
    expect(badges.counts()).toEqual({});
    expect(load).toHaveBeenCalledTimes(1);
  });
});
