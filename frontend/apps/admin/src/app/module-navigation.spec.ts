import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ModuleState } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { adminPermitted } from '@basic/features/admin-layout/admin-guards';
import { STARTER_ADMIN_MODULES } from '@basic/features/admin-layout/admin-modules';
import { entriesOf, navigationOf, pageOf } from '@basic/features/admin-layout/admin-page';

import { routes } from './app.routes';

const pages = routes.find(route => route.children !== undefined)?.children ?? [];

it('gates the actual Customer routes and navigation without gating the shared Content area', () => {
  for (const path of ['customers', 'customers/:id']) {
    expect(pageOf(pages.find(route => route.path === path))?.module).toBe('customers');
  }
  expect(pageOf(pages.find(route => route.path === 'content'))?.module).toBeUndefined();
  const off = entriesOf(
    navigationOf(
      STARTER_ADMIN_MODULES,
      () => true,
      module => module === undefined,
      true,
    ),
  );
  expect(off.map(entry => entry.href)).toContain('/content/pages');
  expect(off.map(entry => entry.href)).not.toContain('/customers');
  const on = (permitted: boolean): string[] =>
    entriesOf(
      navigationOf(
        STARTER_ADMIN_MODULES,
        action => action === 'customers.read' && permitted,
        module => module === undefined || module === 'customers',
        true,
      ),
    ).map(entry => entry.href);
  expect(on(false)).not.toContain('/customers');
  expect(on(true)).toContain('/customers');
});

it('retains the actual off Customer route only with its existing lookup and erasure grants', () => {
  let erase = false;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: AdminSession,
        useValue: {
          me: () => ({ contentModel: 'v4' }),
          can: (action: string | undefined) =>
            action === undefined ||
            action === 'customers.read' ||
            (erase && action === 'customers.delete'),
        },
      },
    ],
  });
  TestBed.inject(ModuleState).adopt([]);
  const route = pages.find(candidate => candidate.path === 'customers');
  const check = (): unknown =>
    TestBed.runInInjectionContext(() =>
      adminPermitted(
        {
          pathFromRoot: [{ routeConfig: route }],
        } as never,
        { url: '/customers' } as never,
      ),
    );
  // The redirect needs the router only for the refusal branch.
  expect(check()).not.toBe(true);
  erase = true;
  expect(check()).toBe(true);
});
