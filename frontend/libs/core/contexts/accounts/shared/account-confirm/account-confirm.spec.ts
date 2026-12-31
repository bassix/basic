import { TestBed } from '@angular/core/testing';
import { AdminTranslationLoader } from '@basic/features/admin-language';
import { provideTransloco } from '@jsverse/transloco';

import { polyfillDialog } from '../../../../testing/dialog';
import { find } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';

import { AccountConfirm } from './account-confirm';

beforeAll(polyfillDialog);

it.each([
  { error: 'admin.customers.conflict', outdated: false },
  { error: 'admin.selection.reason.unknown', outdated: true },
])('moves focus from Confirm to Reload for $error once enabled', async ({ error, outdated }) => {
  TestBed.configureTestingModule({
    providers: [
      provideTransloco({
        config: { availableLangs: ['en'], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  const fixture = TestBed.createComponent(AccountConfirm);
  const ref = fixture.componentRef;
  ref.setInput('action', 'trash');
  ref.setInput('open', true);
  await settle(fixture);
  const dialog = find(fixture.nativeElement as HTMLElement, 'dialog[open]');
  const cancel = find(dialog, '[data-safe] button');
  expect(dialog.ownerDocument.activeElement).toBe(cancel);
  const confirm = find(dialog, 'footer bx-button:last-child button');
  confirm.focus();
  ref.setInput('error', 'admin.users.failed');
  fixture.detectChanges();
  expect(dialog.ownerDocument.activeElement).toBe(confirm);

  ref.setInput('busy', true);
  ref.setInput('error', error);
  ref.setInput('outdated', outdated);
  fixture.detectChanges();
  const reload = find(dialog, 'footer bx-button:last-child button');
  expect(reload.textContent?.trim()).toBe('Reload');
  ref.setInput('busy', false);
  await settle(fixture);
  expect(dialog.ownerDocument.activeElement).toBe(reload);

  cancel.focus();
  ref.setInput('name', 'Updated name');
  fixture.detectChanges();
  expect(dialog.ownerDocument.activeElement).toBe(cancel);
});
