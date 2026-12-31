import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AdminDashboardApi, ModuleState, OutboxApi, ProjectModuleApi } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminDashboard } from '@basic/features/admin-dashboard';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { PROJECT_ADMIN_HOMES } from '@basic/features/admin-layout/admin-modules';
import { entriesOf, navigationOf } from '@basic/features/admin-layout/admin-page';
import { projectAdminHomes } from '@basic/features/admin-layout/project-modules';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { PROJECT_ADMIN_MODULES } from '@project/admin';
import { SITE_DEFAULT_LOCALE, SITE_LOCALES } from '@project/site';
import { of } from 'rxjs';

import { Settings } from './settings/settings';

it('shows the generated dashboard row and settings only while the module is on', async () => {
  const homes = projectAdminHomes(PROJECT_ADMIN_MODULES);
  const api = { get: jest.fn(() => of({ open: false })), put: jest.fn(() => of({ open: true })) };
  const can = (permission?: string): boolean =>
    permission?.startsWith('project.openinghours.') === true;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideTransloco({
        config: { availableLangs: [...SITE_LOCALES], defaultLang: SITE_DEFAULT_LOCALE },
        loader: AdminTranslationLoader,
      }),
      { provide: PROJECT_ADMIN_HOMES, useValue: homes },
      { provide: AdminSession, useValue: { me: () => null, can } },
      { provide: ProjectModuleApi, useValue: api },
      { provide: AdminDashboardApi, useValue: {} },
      { provide: OutboxApi, useValue: {} },
    ],
  });
  await TestBed.inject(AdminLanguage).choose(SITE_DEFAULT_LOCALE);
  const texts = TestBed.inject(TranslocoService);
  const catalogue = (await import(`../../i18n/${SITE_DEFAULT_LOCALE}/admin.json`)) as {
    default: { openinghours: { closed: string } };
  };
  texts.setTranslation({ project: catalogue.default }, SITE_DEFAULT_LOCALE, { merge: true });
  const modules = TestBed.inject(ModuleState);
  const links = (): string[] =>
    entriesOf(navigationOf(homes, can, id => modules.active(id))).map(item => item.href);
  const dashboard = TestBed.createComponent(AdminDashboard);
  const root = dashboard.nativeElement as HTMLElement;
  dashboard.detectChanges();
  expect(api.get).not.toHaveBeenCalled();
  modules.adopt(['project_openinghours']);
  dashboard.detectChanges();
  await dashboard.whenStable();
  dashboard.detectChanges();
  expect(root.querySelector('bx-card')?.textContent).toContain(
    catalogue.default.openinghours.closed,
  );
  expect(links()).toEqual(['/project/openinghours', '/project/openinghours/settings']);
  const settings = TestBed.createComponent(Settings);
  settings.detectChanges();
  await settings.whenStable();
  settings.detectChanges();
  (settings.nativeElement as HTMLElement).querySelector('button')?.click();
  await settings.whenStable();
  expect(api.put).toHaveBeenCalledWith('openinghours', ['settings'], { open: true });
  modules.adopt([]);
  dashboard.detectChanges();
  expect(links()).toEqual([]);
  expect(root.querySelector('bx-card')).toBeNull();
});
