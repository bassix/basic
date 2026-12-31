import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ModuleState, ModulesAdminApi } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { TranslocoService } from '@jsverse/transloco';
import { of } from 'rxjs';

import admin from '../../../../i18n/en/admin.json';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { CommentsSettings } from './comments-settings';

async function render(available = true, writable = true) {
  const api = {
    list: jest.fn(() =>
      of([{ id: 'comments', available, active: false, default: false, core: false }]),
    ),
    switch: jest.fn(() => of([])),
  };
  const load = jest.fn(() => {
    TestBed.inject(ModuleState).adopt(['comments']);
    return Promise.resolve(null);
  });
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      { provide: ModulesAdminApi, useValue: api },
      {
        provide: AdminSession,
        useValue: {
          me: signal({ id: 'operator', contentModel: 'v4' }),
          can: (key: string) => key === 'modules.read' || writable,
          load,
        },
      },
    ],
  });
  await useLanguage();
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const fixture = TestBed.createComponent(CommentsSettings);
  fixture.componentRef.setInput('preferences', {
    defaultOpen: true,
    customersOnly: false,
    notifyOperator: true,
  });
  fixture.componentRef.setInput('readonly', !writable);
  await settle(fixture);
  return { fixture, root: fixture.nativeElement as HTMLElement, api, load };
}

it('edits post defaults without changing the module switch', async () => {
  const { fixture, root, api } = await render();
  const controls = root.querySelectorAll<HTMLInputElement>('bx-switch input');
  expect(controls).toHaveLength(2);
  expect(root.querySelector('dialog')).toBeNull();
  controls[0]?.click();
  await settle(fixture);
  expect(fixture.componentInstance.preferences()).toEqual({
    defaultOpen: false,
    customersOnly: false,
    notifyOperator: true,
  });
  expect(api.switch).not.toHaveBeenCalled();
});

it('offers the customer audience only while customer accounts are active', async () => {
  const { fixture, root } = await render();
  expect(root.querySelector('select')?.textContent).not.toContain('Signed-in customers');
  TestBed.inject(ModuleState).adopt(['customers']);
  await settle(fixture);
  expect(root.querySelector('select')?.textContent).toContain('Signed-in customers');
});

it('says below the choice that a stored customer audience does not apply while Customers is off', async () => {
  const { fixture, root } = await render();
  fixture.componentRef.setInput('preferences', {
    defaultOpen: true,
    customersOnly: true,
    notifyOperator: true,
  });
  await settle(fixture);
  expect(root.querySelector('bx-form-field .hint')?.textContent?.trim()).toBe(
    admin.commentsSettings.audienceStored,
  );
  fixture.componentRef.setInput('preferences', {
    defaultOpen: true,
    customersOnly: false,
    notifyOperator: true,
  });
  await settle(fixture);
  expect(root.querySelector('bx-form-field .hint')).toBeNull();
});

it('says below the choice that nobody can sign in while the customer area is off', async () => {
  const { fixture, root } = await render();
  fixture.componentRef.setInput('preferences', {
    defaultOpen: true,
    customersOnly: true,
    notifyOperator: true,
  });
  TestBed.inject(ModuleState).adopt(['comments', 'customers']);
  await settle(fixture);
  expect(root.querySelector('bx-form-field .hint')?.textContent?.trim()).toBe(
    admin.commentsSettings.audienceNoArea,
  );
  TestBed.inject(ModuleState).adopt(['comments', 'customers', 'customer_account']);
  await settle(fixture);
  expect(root.querySelector('bx-form-field .hint')).toBeNull();
});

it('hides an unavailable module and retains read-only post defaults without write permission', async () => {
  const unavailable = await render(false);
  expect(unavailable.root.querySelector('section')).toBeNull();
  unavailable.fixture.destroy();
  TestBed.resetTestingModule();
  const reader = await render(true, false);
  expect(reader.root.querySelectorAll('bx-switch input:disabled')).toHaveLength(2);
  expect(reader.api.switch).not.toHaveBeenCalled();
});
