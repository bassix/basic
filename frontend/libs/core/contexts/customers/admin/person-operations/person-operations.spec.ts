import { TestBed } from '@angular/core/testing';
import { ApiError } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { PasswordConfirmation } from '@basic/contexts/accounts/shared';
import { PeopleApi } from '@basic/contexts/customers/api';
import { type FakePeopleApi } from '@basic/contexts/customers/api/fake';
import { AdminPageLabel } from '@basic/features/admin-layout/admin-page-label';
import { concatMap, firstValueFrom, Subject, throwError } from 'rxjs';

import { find } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { button, fakePerson, personTesting, quiet } from '../person-testing';

import { PersonOperations } from './person-operations';

/** One customer, one action, from the customer page: what the dialog says when the page is behind. */
describe('trash, restore and deletion of one customer', () => {
  it('moves the whole company to trash, including its contacts and addresses', async () => {
    const harness = await personTesting();
    const company = await fakePerson('person@example.invalid', { companyName: 'Office Ltd' });
    await harness.navigateByUrl('/customers/' + company.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    button(find(root, '.actions'), 'Move to trash').click();
    await quiet(harness);
    const dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain(
      'Office Ltd is moved to the trash with its contact persons, contact details and addresses',
    );
    expect(dialog.textContent).not.toContain('person@example.invalid');
  });

  it.each([
    [
      'restore',
      true,
      'The company Office Ltd returns to the list unchanged with its contact persons',
    ],
    [
      'delete',
      true,
      'The company Office Ltd is deleted for good with its contact persons, contact details, addresses and accounts',
    ],
    [
      'trash',
      false,
      'The company Office Ltd is moved to the trash with its contact details and addresses',
    ],
    [
      'restore',
      false,
      'The company Office Ltd returns to the list unchanged with its contact details and addresses. No mail is sent.',
    ],
    [
      'delete',
      false,
      'The company Office Ltd is deleted for good with its contact details and addresses',
    ],
  ] as const)(
    'names the company for %s with contact person present %s',
    async (action, contact, expected) => {
      await personTesting();
      const company = contact
        ? await fakePerson('holder@example.invalid', { companyName: 'Office Ltd' })
        : await firstValueFrom(
            TestBed.inject(PeopleApi).create({ kind: 'company', companyName: 'Office Ltd' }),
          );
      const fixture = TestBed.createComponent(PersonOperations);
      fixture.componentRef.setInput('people', [company]);
      fixture.componentRef.setInput('accounts', true);
      fixture.componentRef.setInput('action', action);
      fixture.componentRef.setInput('open', true);
      await settle(fixture);
      const body = find(fixture.nativeElement as HTMLElement, 'dialog[open] p').textContent;
      expect(body).toContain(expected);
      expect(body).not.toContain('holder@example.invalid');
      if (!contact) expect(body).not.toMatch(/contact person|account/i);
      fixture.componentRef.setInput('accounts', false);
      await settle(fixture);
      if (action === 'delete') {
        expect(find(fixture.nativeElement as HTMLElement, 'dialog[open] p').textContent).toContain(
          'Permanently delete Office Ltd',
        );
      }
      expect(find(fixture.nativeElement as HTMLElement, 'dialog[open] p').textContent).not.toMatch(
        /account|invitation|sign in|holder@example.invalid/i,
      );
    },
  );

  it.each([
    ['deactivate', 'active', 'Ada'],
    ['reactivate', 'deactivated', ''],
  ] as const)(
    'names the account holder and company when staff %s an account',
    async (action, account, firstName) => {
      const harness = await personTesting();
      const email = 'holder@example.invalid';
      const company = await fakePerson(email, { companyName: 'Office Ltd', firstName, account });
      await harness.navigateByUrl('/customers/' + company.id);
      await quiet(harness);
      const root = harness.fixture.nativeElement as HTMLElement;
      const label = action === 'deactivate' ? 'Deactivate' : 'Reactivate';
      button(
        find(root, '.contact'),
        action === 'reactivate' ? 'Reactivate the account of ' + email + ' (Office Ltd)' : label,
      ).click();
      await quiet(harness);
      const dialog = find(root, 'dialog[open]');
      const target = (firstName || email) + ' (Office Ltd)';
      expect(find(dialog, 'h2').textContent).toBe(label + ' the account of ' + target + '?');
      button(dialog, label).click();
      await quiet(harness);
      expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toContain(
        'account of ' + target,
      );
    },
  );

  it('says what became of an action whose place is gone, failures included', async () => {
    await personTesting();
    const api = TestBed.inject(PeopleApi);
    const [first, second] = [
      await fakePerson('gone-one@example.invalid'),
      await fakePerson('gone-two@example.invalid'),
    ];
    await firstValueFrom(api.edit(second, { mainPerson: { firstName: 'Elsewhere' } }));
    const toasts = TestBed.inject(ToastService);
    const answer = new Subject<never>();
    const run = async (bulk: boolean, leave: 'close' | 'destroy'): Promise<void> => {
      const fixture = TestBed.createComponent(PersonOperations);
      fixture.componentRef.setInput('people', bulk ? [first, second] : [first]);
      fixture.componentRef.setInput('action', 'trash');
      fixture.componentRef.setInput('bulk', bulk);
      fixture.componentRef.setInput('open', true);
      await settle(fixture);
      const gate = new Subject<void>();
      const request = bulk ? api.bulk.bind(api) : null;
      if (request)
        jest
          .spyOn(api, 'bulk')
          .mockImplementationOnce((...args) => gate.pipe(concatMap(() => request(...args))));
      else jest.spyOn(api, 'act').mockReturnValueOnce(answer);
      find(
        fixture.nativeElement as HTMLElement,
        'dialog footer bx-button:last-child button',
      ).click();
      if (leave === 'close') fixture.componentRef.setInput('open', false);
      await settle(fixture);
      if (leave === 'destroy') fixture.destroy();
      if (bulk) gate.next();
      else answer.error(new ApiError(500));
      await new Promise(resolve => setTimeout(resolve));
    };

    await run(true, 'destroy');
    expect(toasts.toasts().at(-1)).toMatchObject({ kind: 'error' });
    expect(toasts.toasts().at(-1)?.message).toContain('1 moved to the trash, 1 failed');
    expect(toasts.toasts().at(-1)?.message).toContain('This customer has changed.');

    await run(false, 'close');
    expect(toasts.toasts().at(-1)).toMatchObject({
      message: 'gone-one@example.invalid: The change could not be saved',
      kind: 'error',
    });
  });

  it.each([new ApiError(0, { code: 'mutation_timeout' }), new ApiError(0), new ApiError(200)])(
    'calls a missing or unreadable answer an unknown outcome and offers to read again (%#)',
    async lost => {
      const harness = await personTesting();
      const guest = await fakePerson('timeout@example.invalid');
      await harness.navigateByUrl('/customers/' + guest.id);
      await quiet(harness);
      const root = harness.fixture.nativeElement as HTMLElement;
      jest.spyOn(TestBed.inject(PeopleApi), 'act').mockReturnValue(throwError(() => lost));
      button(find(root, '.actions'), 'Move to trash').click();
      await quiet(harness);
      const action = button(find(root, 'dialog[open]'), 'Move to trash');
      action.focus();
      action.click();
      await quiet(harness);
      const dialog = find(root, 'dialog[open]');
      expect(find(dialog, '[role="alert"]').textContent).toContain(
        'Result unknown. Check this item before trying again.',
      );
      expect(button(dialog, 'Reload').disabled).toBe(false);
      expect(dialog.ownerDocument.activeElement).toBe(button(dialog, 'Reload'));
    },
  );

  it('refuses an action on a customer who changed elsewhere and offers to read again', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const guest = await fakePerson('behind@example.invalid', { firstName: 'Ada' });
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    await firstValueFrom(api.edit(guest, { mainPerson: { firstName: 'Elsewhere' } }));
    const act = jest.spyOn(api, 'act');
    button(find(root, '.actions'), 'Move to trash').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'Move to trash').click();
    await quiet(harness);
    // The revision the page showed is the one that was sent.
    expect(act).toHaveBeenCalledWith(
      expect.objectContaining({ id: guest.id, version: 1 }),
      'trash',
      false,
    );
    const dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain('This customer has changed. Reload before continuing.');
    expect(() => button(dialog, 'Move to trash')).toThrow();
    expect((await firstValueFrom(api.one(guest.id))).status).toBe('active');

    button(dialog, 'Reload').click();
    await quiet(harness);
    expect(root.querySelector('dialog[open]')).toBeNull();
    expect(TestBed.inject(AdminPageLabel).value()).toBe('Elsewhere');
    // Opened again, the dialog asks anew and the action goes through with the revision that was read.
    button(find(root, '.actions'), 'Move to trash').click();
    await quiet(harness);
    expect(find(root, 'dialog[open]').querySelector('bx-alert')).toBeNull();
    button(find(root, 'dialog[open]'), 'Move to trash').click();
    await quiet(harness);
    expect(act).toHaveBeenLastCalledWith(expect.objectContaining({ version: 2 }), 'trash', false);
    expect((await firstValueFrom(api.one(guest.id))).status).toBe('trash');
  });

  it('says that a customer is gone, although the single answer has no code, and offers to read again', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi) as FakePeopleApi;
    const guest = await fakePerson('vanished@example.invalid');
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    api.people = [];
    button(find(root, '.actions'), 'Move to trash').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'Move to trash').click();
    await quiet(harness);
    const dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain('This customer is no longer available.');
    expect(() => button(dialog, 'Move to trash')).toThrow();
    button(dialog, 'Reload').click();
    await quiet(harness);
    expect(root.querySelector('dialog[open]')).toBeNull();
    expect(root.querySelector('.actions')).toBeNull();
    expect(root.textContent).toContain('This customer is no longer available.');
  });

  it('ends an open password question when the page is left or shows another customer', async () => {
    const harness = await personTesting();
    const first = await fakePerson('asked@example.invalid');
    const second = await fakePerson('next@example.invalid');
    const confirmation = TestBed.inject(PasswordConfirmation);
    const generation = (): number => TestBed.inject(AdminSession).generation();
    await harness.navigateByUrl('/customers/' + first.id);
    await quiet(harness);
    // The frame asks for the password of an action of this page; the dialog lives outside the page.
    const onPage = confirmation.request(generation);
    expect(confirmation.open()).toBe(true);
    await harness.navigateByUrl('/customers');
    await quiet(harness);
    await expect(onPage).resolves.toBe(false);
    expect(confirmation.open()).toBe(false);

    await harness.navigateByUrl('/customers/' + first.id);
    await quiet(harness);
    const forFirst = confirmation.request(generation);
    await harness.navigateByUrl('/customers/' + second.id);
    await quiet(harness);
    await expect(forFirst).resolves.toBe(false);
    expect(confirmation.open()).toBe(false);
  });

  it('names a cancelled password question as what it is', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const guest = await fakePerson('unconfirmed@example.invalid');
    await firstValueFrom(api.act(guest, 'trash'));
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    jest
      .spyOn(api, 'act')
      .mockReturnValue(
        throwError(() => new ApiError(403, { code: 'password_confirmation_required' })),
      );
    button(find(root, '.actions'), 'Delete permanently').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'Delete permanently').click();
    await quiet(harness);
    const dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain('Confirm your password');
    expect(dialog.textContent).not.toContain('could not be saved');
    // Nothing is outdated: the action can be confirmed again.
    expect(button(dialog, 'Delete permanently').disabled).toBe(false);
  });

  it('restores a customer from the trash through the page', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const guest = await fakePerson('back@example.invalid');
    await firstValueFrom(api.act(guest, 'trash'));
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.querySelector('form')).toBeNull();
    button(find(root, '.actions'), 'Restore').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'Restore').click();
    await quiet(harness);
    expect((await firstValueFrom(api.one(guest.id))).status).toBe('active');
    expect(root.querySelector('form')).not.toBeNull();
  });
});
