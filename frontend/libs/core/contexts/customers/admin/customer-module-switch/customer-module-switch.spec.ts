import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ModuleState, ModulesAdminApi } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { TranslocoService } from '@jsverse/transloco';

import admin from '../../../../i18n/en/admin.json';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { CustomerModuleSwitch } from './customer-module-switch';

it('keeps preferences on Website and links activation to Modules without a competing command', async () => {
  const api = { list: jest.fn(), switch: jest.fn() };
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideRouter([]),
      { provide: ModulesAdminApi, useValue: api },
      { provide: AdminSession, useValue: { can: () => true } },
    ],
  });
  await useLanguage();
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const fixture = TestBed.createComponent(CustomerModuleSwitch);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('section')?.textContent).toContain(
    'Switch the module on to change its settings',
  );
  expect(root.querySelector('input,select,textarea,bx-section-footer')).toBeNull();
  expect(root.querySelector('button, bx-dialog')).toBeNull();
  expect(root.querySelector('a')?.getAttribute('href')).toBe('/modules');
  TestBed.inject(ModuleState).adopt(['customers']);
  await settle(fixture);
  expect(root.querySelector('h2')?.textContent?.trim()).toBe('Customers');
  expect(api.list).not.toHaveBeenCalled();
  expect(api.switch).not.toHaveBeenCalled();
});
