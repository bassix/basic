import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import { ApiError } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { PasswordConfirmation } from '@basic/contexts/accounts/shared';
import {
  type ContactPerson,
  CustomersApi,
  PeopleApi,
  type PersonCustomer,
  type PersonInvitationDelivery,
} from '@basic/contexts/customers/api';
import { type FakePeopleApi } from '@basic/contexts/customers/api/fake';
import { AdminPageLabel } from '@basic/features/admin-layout/admin-page-label';
import { concatMap, filter, firstValueFrom, of, Subject, throwError } from 'rxjs';

import { fieldLocks, find, settleAlerts } from '../../../../testing/dom';
import { savedFiles } from '../customer-testing';
import { button, emailOf, fakePerson, personTesting, quiet, rounds, type } from '../person-testing';

const LAST_NAME = 'form input[name$="lastName"]';
const FIRST_NAME = 'form input[name$="firstName"]';
const typed = (root: ParentNode, selector: string): string =>
  find<HTMLInputElement>(root, selector).value;
const submit = (root: ParentNode): boolean =>
  find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));

describe('customer of the person model', () => {
  it('keeps a legacy draft after a duplicate and asks to reload after a stale correction', async () => {
    const harness = await personTesting();
    const accounts = TestBed.inject(CustomersApi);
    const legacy = await firstValueFrom(
      accounts.invite({ email: 'legacy-number@example.invalid' }),
    );
    jest
      .spyOn(accounts, 'one')
      .mockImplementation(() => of({ ...legacy, customerNumber: 'OLD-1' }));
    const pending = new Subject<never>();
    const correct = jest
      .spyOn(TestBed.inject(PeopleApi), 'correctNumber')
      .mockReturnValueOnce(pending)
      .mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'version_conflict' })));
    await harness.navigateByUrl('/customers/legacy/' + legacy.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('OLD-1');
    button(root, 'Change customer number').click();
    await quiet(harness);
    const dialog = find(root, 'bx-customer-number dialog[open]');
    expect(document.activeElement).toBe(find(dialog, 'input'));
    const warning = find(dialog, 'p');
    expect(warning.textContent).toContain('The previous number cannot be used again.');
    expect(dialog.getAttribute('aria-describedby')).toBe(warning.id);
    type(dialog, 'input', 'DUP-1');
    submit(dialog);
    await quiet(harness);
    expect(fieldLocks(dialog)).toEqual([true]);
    pending.error(
      new ApiError(409, {
        code: 'state_conflict',
        violations: [{ field: 'customerNumber', code: 'duplicate' }],
      }),
    );
    await quiet(harness);
    expect(fieldLocks(dialog)).toEqual([false]);
    expect(correct).toHaveBeenCalledWith(
      expect.objectContaining({ id: legacy.id, version: legacy.version }),
      true,
      'DUP-1',
    );
    expect(dialog.textContent).toContain('This customer number has already been used.');
    expect(typed(dialog, 'input')).toBe('DUP-1');
    type(dialog, 'input', 'ab c!');
    await quiet(harness);
    expect(dialog.textContent).not.toContain('already been used');
    submit(dialog);
    await quiet(harness);
    expect(dialog.textContent).toContain('Enter up to 20 letters');
    expect(dialog.textContent).not.toContain('already been used');
    expect(dialog.querySelectorAll('.buttons bx-button')).toHaveLength(2);
    type(dialog, 'input', 'NEXT-2');
    submit(dialog);
    await quiet(harness);
    expect(button(dialog, 'Reload').disabled).toBe(false);
    button(dialog, 'Reload').click();
    await quiet(harness);
    button(root, 'Keep editing').click();
    await quiet(harness);
    expect(typed(find(root, 'bx-customer-number dialog[open]'), 'input')).toBe('NEXT-2');
    expect(correct).toHaveBeenCalledTimes(2);
  });

  it('corrects a number only after valid confirmation and refreshes the revision', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const customer = await firstValueFrom(api.create({ mainPerson: { lastName: 'Postal' } }));
    const correct = jest.spyOn(api, 'correctNumber');
    await harness.navigateByUrl('/customers/' + customer.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(find(root, '.facts').textContent).not.toContain('E-mail address');
    expect(root.querySelector('.facts dd:empty')).toBeNull();
    button(root, 'Change customer number').click();
    await quiet(harness);
    const dialog = find(root, 'bx-customer-number dialog[open]');
    expect(dialog.textContent).toContain('The previous number cannot be used again.');
    type(dialog, 'input', 'invalid!');
    submit(dialog);
    await quiet(harness);
    expect(correct).not.toHaveBeenCalled();
    type(dialog, 'input', 'ABC-2');
    submit(dialog);
    await quiet(harness);
    expect(correct).toHaveBeenCalledWith(
      expect.objectContaining({ id: customer.id, version: 1 }),
      false,
      'ABC-2',
    );
    expect(root.textContent).toContain('ABC-2');
    expect((await firstValueFrom(api.one(customer.id))).version).toBe(2);
  });

  it('allows the sole contact with a surname and no email to become a private customer', async () => {
    const harness = await personTesting();
    const company = await firstValueFrom(
      TestBed.inject(PeopleApi).create({
        kind: 'company',
        companyName: 'Office Ltd',
        mainPerson: { lastName: 'Desk' },
      }),
    );
    await harness.navigateByUrl('/customers/' + company.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const select = find<HTMLSelectElement>(root, '.kind-field select');
    expect(select.disabled).toBe(false);
    select.value = 'person';
    select.dispatchEvent(new Event('change'));
    await quiet(harness);
    find(root, 'form.form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    const dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain('private customer');
    button(dialog, 'Continue as private customer').click();
    await quiet(harness);
    expect(await firstValueFrom(TestBed.inject(PeopleApi).one(company.id))).toMatchObject({
      kind: 'person',
      mainPerson: { lastName: 'Desk', email: null },
    });
  });

  it('explains why a company without a contact person cannot change type yet', async () => {
    const harness = await personTesting();
    const company = await firstValueFrom(
      TestBed.inject(PeopleApi).create({ kind: 'company', companyName: 'Office Ltd' }),
    );
    await harness.navigateByUrl('/customers/' + company.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const field = find(root, 'form fieldset bx-form-field');
    expect(find<HTMLSelectElement>(field, 'select').disabled).toBe(true);
    expect(field.textContent).toContain(
      'To make this a private customer, add a contact person first.',
    );
  });

  it('puts the focus on the field the server refused, in a new customer and in a change', async () => {
    const harness = await personTesting();
    const root = harness.fixture.nativeElement as HTMLElement;
    const refused = new ApiError(422, { violations: [{ field: 'email', code: 'invalid' }] });
    const api = TestBed.inject(PeopleApi);
    const answer = async (method: 'create' | 'edit', form: Element): Promise<void> => {
      const late = new Subject<PersonCustomer>();
      jest.spyOn(api, method).mockReturnValueOnce(late);
      find<HTMLInputElement>(form, 'input[name$="lastName"]').focus();
      submit(form.parentElement ?? form);
      await rounds(harness);
      late.error(refused);
      await quiet(harness);
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(document.activeElement).toBe(find(form, 'input[type="email"]'));
      expect(find(form, 'input[type="email"]').hasAttribute('tabindex')).toBe(false);
    };
    button(find(root, '.page-actions'), 'Add customer').click();
    await quiet(harness);
    const dialog = find(root, 'bx-person-create dialog[open]');
    type(dialog, 'input[type="email"]', 'refused@example.invalid');
    await answer('create', find(dialog, 'form'));

    const guest = await fakePerson('refused-change@example.invalid');
    button(dialog, 'Cancel').click();
    await quiet(harness);
    button(root, 'Discard changes').click();
    await quiet(harness);
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    type(root, LAST_NAME, '+49 1');
    await quiet(harness);
    await answer('edit', find(root, 'form'));
  });

  it('gives the focus to the heading when a success took its place away', async () => {
    const harness = await personTesting();
    const guest = await fakePerson('focus@example.invalid');
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const heading = document.body.appendChild(document.createElement('h1'));
    const done = async (): Promise<void> => {
      await quiet(harness);
      await new Promise(resolve => setTimeout(resolve, 10));
      await quiet(harness);
    };
    const save = button(find(root, 'form'), 'Save changes');
    type(root, LAST_NAME, '+49 1');
    await quiet(harness);
    save.focus();
    submit(root);
    await done();
    expect(document.activeElement).toBe(heading);

    // The answer comes behind the leave question, and "Keep editing" has nothing to go back to.
    const api = TestBed.inject(PeopleApi);
    const edit = api.edit.bind(api);
    const gate = new Subject<void>();
    jest
      .spyOn(api, 'edit')
      .mockImplementationOnce((...args) => gate.pipe(concatMap(() => edit(...args))));
    type(root, LAST_NAME, '+49 2');
    await quiet(harness);
    (document.activeElement as HTMLElement).blur();
    submit(root);
    await rounds(harness);
    const leaving = harness.navigateByUrl('/customers');
    await rounds(harness);
    gate.next();
    gate.complete();
    // Not stable while the question holds the navigation.
    await rounds(harness);
    await new Promise(resolve => setTimeout(resolve, 10));
    button(find(root, 'dialog[open]'), 'Keep editing').click();
    await leaving;
    await done();
    expect(document.activeElement).toBe(heading);

    button(find(root, '.actions'), 'Move to trash').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'Move to trash').click();
    await done();
    expect(document.activeElement).toBe(heading);
    heading.remove();
  });

  it('leaves the next customer open while a save of the last one still runs', async () => {
    const harness = await personTesting();
    const first = await fakePerson('first-busy@example.invalid');
    const second = await fakePerson('second-busy@example.invalid');
    await harness.navigateByUrl('/customers/' + first.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    jest.spyOn(TestBed.inject(PeopleApi), 'edit').mockReturnValue(new Subject<PersonCustomer>());
    type(root, LAST_NAME, '+49 1');
    await quiet(harness);
    submit(root);
    await rounds(harness);
    const leaving = harness.navigateByUrl('/customers/' + second.id);
    await rounds(harness);
    button(find(root, 'dialog[open]'), 'Discard changes').click();
    await leaving;
    await rounds(harness);
    expect(fieldLocks(find(root, 'form'))).toEqual([false, false, false, false, false]);
  });

  it('closes the question of an action whose right is gone', async () => {
    const harness = await personTesting();
    const guest = await fakePerson('right@example.invalid');
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    button(find(root, '.actions'), 'Move to trash').click();
    await quiet(harness);
    const session = TestBed.inject(AdminSession);
    const me = session.me();
    if (!me) throw new Error('no session');
    await session.update({
      ...me,
      permissions: me.permissions.filter(permission => permission !== 'customers.delete'),
    });
    await quiet(harness);
    expect(root.querySelector('dialog[open]')).toBeNull();
  });

  it('locks the fields of a new customer until the answer, and keeps them after a failure', async () => {
    const harness = await personTesting();
    const root = harness.fixture.nativeElement as HTMLElement;
    const answer = new Subject<PersonCustomer>();
    jest.spyOn(TestBed.inject(PeopleApi), 'create').mockReturnValue(answer);
    button(find(root, '.page-actions'), 'Add customer').click();
    await quiet(harness);
    const dialog = find(root, 'bx-person-create dialog[open]');
    type(dialog, 'input[type="email"]', 'late-canary@example.invalid');
    type(dialog, 'input[name$="lastName"]', 'Name111');
    submit(dialog);
    await rounds(harness);
    expect(fieldLocks(dialog)).toEqual([true, true, true, true, true, true]);
    expect(find<HTMLButtonElement>(dialog, 'header button').disabled).toBe(true);

    answer.error(new ApiError(503));
    await quiet(harness);
    expect(fieldLocks(dialog)).toEqual([false, false, false, false, false, false]);
    expect(typed(dialog, 'input[name$="lastName"]')).toBe('Name111');
  });

  it('locks the fields of a change until the answer, and keeps them after a failure', async () => {
    const harness = await personTesting();
    const guest = await fakePerson('locked-canary@example.invalid', { firstName: 'Ada' });
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const answer = new Subject<PersonCustomer>();
    jest.spyOn(TestBed.inject(PeopleApi), 'edit').mockReturnValue(answer);
    type(root, LAST_NAME, 'Name222');
    await quiet(harness);
    submit(root);
    await rounds(harness);
    expect(fieldLocks(find(root, 'form'))).toEqual([true, true, true, true, true]);

    answer.error(new ApiError(503));
    await quiet(harness);
    expect(fieldLocks(find(root, 'form'))).toEqual([false, false, false, false, false]);
    expect(typed(root, LAST_NAME)).toBe('Name222');
  });

  it('tells an unknown customer from a load that failed', async () => {
    const harness = await personTesting();
    const root = harness.fixture.nativeElement as HTMLElement;
    await harness.navigateByUrl('/customers/00000000-0000-7000-8000-000000000000');
    await quiet(harness);
    expect(root.textContent).toContain('This customer is no longer available.');

    const guest = await fakePerson('load-canary@example.invalid');
    jest
      .spyOn(TestBed.inject(PeopleApi), 'one')
      .mockReturnValue(throwError(() => new ApiError(503)));
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    expect(root.textContent).toContain('The customers could not be loaded');
    expect(root.textContent).not.toContain('no longer available');
    expect(button(root, 'Try again').disabled).toBe(false);
  });

  it('changes a guest and sends only what staff changed', async () => {
    const harness = await personTesting();
    const guest = await fakePerson('detail-canary@example.invalid', { firstName: 'Ada' });
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.querySelector('bx-customer-detail')).toBeNull();
    expect(TestBed.inject(AdminPageLabel).value()).toBe('Ada');
    expect(root.textContent).toContain('No account');
    // Nothing of the account model: no address list of today, no link to Users.
    expect(root.querySelector('.address-list')).toBeNull();
    expect(root.querySelector('a[href^="/users"]')).toBeNull();
    const save = button(find(root, 'form'), 'Save changes');
    expect(save.disabled).toBe(true);

    const edit = jest.spyOn(TestBed.inject(PeopleApi), 'edit');
    type(root, 'form input[type="email"]', 'moved-canary@example.invalid');
    type(root, 'form input[name$="lastName"]', 'Name000');
    await quiet(harness);
    find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    expect(edit).toHaveBeenCalledWith(expect.objectContaining({ id: guest.id, version: 1 }), {
      mainPerson: { email: 'moved-canary@example.invalid', lastName: 'Name000' },
    });
    expect(TestBed.inject(ToastService).toasts().at(-1)).toMatchObject({
      message: 'Changes saved.',
      kind: 'success',
    });
    expect(find<HTMLInputElement>(root, 'form input[type="email"]').value).toBe(
      'moved-canary@example.invalid',
    );
    expect(find(root, '.facts').textContent).not.toContain('moved-canary@example.invalid');
    expect(button(find(root, 'form'), 'Save changes').disabled).toBe(true);
    expect(TestBed.inject(Router).url).not.toContain('canary');
  });

  it('cannot be dismissed while the action runs', async () => {
    const harness = await personTesting();
    const guest = await fakePerson('locked@example.invalid');
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const answer = new Subject<null>();
    jest.spyOn(TestBed.inject(PeopleApi), 'act').mockReturnValue(answer);
    button(find(root, '.actions'), 'Move to trash').click();
    await quiet(harness);
    const dialog = find<HTMLDialogElement>(root, 'dialog[open]');
    button(dialog, 'Move to trash').click();
    await quiet(harness);

    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    find<HTMLButtonElement>(dialog, 'header button').click();
    // The second Escape: the browser closes without asking.
    dialog.close();
    await quiet(harness);
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(find<HTMLButtonElement>(dialog, 'header button').disabled).toBe(true);

    // Whatever still reaches the form while the action runs is not thrown away by its answer.
    type(root, LAST_NAME, 'Name111');
    await quiet(harness);
    const read = jest.spyOn(TestBed.inject(PeopleApi), 'one');
    answer.next(null);
    answer.complete();
    await quiet(harness);
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(read).not.toHaveBeenCalled();
    expect(typed(root, LAST_NAME)).toBe('Name111');
    expect(root.textContent).toContain('This customer has changed');
    expect(button(find(root, 'form'), 'Save changes').disabled).toBe(true);
  });

  it.each([
    ['another customer', false],
    ['the same customer again', true],
  ])('leaves what is typed on %s alone when the answer arrives', async (_, back) => {
    const harness = await personTesting();
    const first = await fakePerson('late-first@example.invalid');
    const second = await fakePerson('late-second@example.invalid');
    await harness.navigateByUrl('/customers/' + first.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const api = TestBed.inject(PeopleApi);
    const answer = new Subject<null>();
    jest.spyOn(api, 'act').mockReturnValue(answer);
    button(find(root, '.actions'), 'Move to trash').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'Move to trash').click();
    await harness.navigateByUrl('/customers/' + second.id);
    await quiet(harness);
    if (back) {
      await harness.navigateByUrl('/customers/' + first.id);
      await quiet(harness);
    }
    type(root, LAST_NAME, 'Name222');
    await quiet(harness);
    const read = jest.spyOn(api, 'one');

    answer.next(null);
    answer.complete();
    await quiet(harness);
    expect(read).not.toHaveBeenCalled();
    expect(typed(root, LAST_NAME)).toBe('Name222');
  });

  it('explains a protected email without revealing an unavailable account', async () => {
    const harness = await personTesting('/customers', 'person', () => {
      (TestBed.inject(PeopleApi) as FakePeopleApi).customerArea = false;
    });
    const member = await fakePerson('member@example.invalid');
    await harness.navigateByUrl('/customers/' + member.id + '?owner=record');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    jest.spyOn(TestBed.inject(PeopleApi), 'edit').mockReturnValueOnce(
      throwError(
        () =>
          new ApiError(422, {
            code: 'validation',
            violations: [{ field: 'email', code: 'has_account' }],
          }),
      ),
    );
    type(root, 'form input[type="email"]', 'other@example.invalid');
    submit(root);
    await quiet(harness);
    expect(find(root, 'form').textContent).toContain(
      'Only the customer can change this e-mail address.',
    );
    expect(root.textContent).not.toMatch(/account|invit|sign.in/i);
  });

  it('never offers the address of a customer with an account for change', async () => {
    const harness = await personTesting();
    const member = await fakePerson('member@example.invalid', { account: 'active' });
    await harness.navigateByUrl('/customers/' + member.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.querySelector('form input[type="email"]')).toBeNull();
    expect(find(root, 'form').textContent).toContain(
      'This customer has an account and changes the e-mail address there',
    );
    // The API refuses as well, should a stale form still send the address.
    await expect(
      firstValueFrom(
        TestBed.inject(PeopleApi).edit(member, { mainPerson: { email: 'other@example.invalid' } }),
      ),
    ).rejects.toMatchObject({ status: 422, violations: [{ field: 'email', code: 'has_account' }] });
  });

  it('corrects the address of an invited customer, whose invitation ends with it', async () => {
    const harness = await personTesting();
    const invited = await fakePerson('wrnog@example.invalid', {
      account: 'invited',
      invitedAt: new Date().toISOString(),
      invitationDelivery: 'accepted',
    });
    await harness.navigateByUrl('/customers/' + invited.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const email = find<HTMLInputElement>(root, 'form input[type="email"]');
    expect(email.getAttribute('aria-describedby')).toBe(find(root, 'form .hint').id);
    expect(find(root, 'form .hint').textContent.trim()).toBe(
      'If you change the address, the previous invitation stops working.',
    );
    expect(find(root, 'form').textContent).not.toContain('This customer has an account');
    type(root, 'form input[type="email"]', 'wrong@example.invalid');
    await quiet(harness);
    button(find(root, 'form'), 'Save changes').click();
    await quiet(harness);
    expect(find<HTMLInputElement>(root, 'form input[type="email"]').value).toBe(
      'wrong@example.invalid',
    );
    expect(find(root, '.facts').textContent).not.toContain('wrong@example.invalid');
    expect(find(root, '.facts').textContent).toContain('Invitation mailCancelled');

    // No pause: the last invitation can no longer be used.
    button(root, 'Invite again').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'Invite again').click();
    await quiet(harness);
    expect(root.querySelector('dialog[open]')).toBeNull();
    expect(find(root, '.facts').textContent).toContain('Invitation mailWaiting to be sent');
  });

  it('asks before leaving unsaved changes and names an address that is taken', async () => {
    const harness = await personTesting();
    const holder = await fakePerson('holder@example.invalid');
    const guest = await fakePerson('leaving@example.invalid');
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    type(root, 'form input[type="email"]', emailOf(holder));
    await quiet(harness);
    // The navigation waits for the answer, so the page never becomes stable before the click.
    const leaving = TestBed.inject(Router).navigateByUrl('/customers');
    for (let round = 0; round < 3; round += 1) {
      harness.fixture.detectChanges();
      await new Promise(resolve => setTimeout(resolve));
    }
    button(find(root, 'dialog[open]'), 'Keep editing').click();
    await expect(leaving).resolves.toBe(false);
    await quiet(harness);
    expect(TestBed.inject(Router).url).toContain('/customers/' + guest.id);

    find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    expect(root.textContent).toContain('This address already belongs to a customer.');
    expect(root.querySelector('bx-alert a')?.getAttribute('href')).toBe('/customers/' + holder.id);
    // The corrected address is another one: neither the message nor the link belongs to it.
    type(root, 'form input[type="email"]', 'corrected@example.invalid');
    await quiet(harness);
    expect(root.querySelector('bx-alert')).toBeNull();
    expect((await firstValueFrom(TestBed.inject(PeopleApi).one(guest.id))).mainPerson?.email).toBe(
      emailOf(guest),
    );
  });

  it('moves to the trash, shows the customer read only and returns to the trash after deletion', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const guest = await fakePerson('gone@example.invalid');
    await harness.navigateByUrl('/customers/' + guest.id + '?size=50');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    button(find(root, '.actions'), 'Move to trash').click();
    await quiet(harness);
    expect(find(root, 'dialog[open]').textContent).toContain(
      'gone@example.invalid leaves the list and waits in the trash.',
    );
    button(find(root, 'dialog[open]'), 'Move to trash').click();
    await quiet(harness);
    expect(root.querySelector('form')).toBeNull();
    expect(find(root, '.facts').textContent).toContain('In the trash since');
    const act = jest.spyOn(api, 'act');
    button(find(root, '.actions'), 'Delete permanently').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'Delete permanently').click();
    await quiet(harness);
    expect(act).toHaveBeenCalledWith(expect.objectContaining({ id: guest.id }), 'delete', false);
    const url = TestBed.inject(Router).parseUrl(TestBed.inject(Router).url);
    expect(url.queryParams).toMatchObject({ view: 'trash', size: '50' });
    expect(root.querySelector('bx-person-list')).not.toBeNull();
    expect(root.textContent).not.toContain('gone@example.invalid');
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe(
      'Customer deleted permanently',
    );
  });

  it('leaves the message about a taken address behind when the user opens the other customer', async () => {
    const harness = await personTesting();
    const holder = await fakePerson('holder@example.invalid');
    const guest = await fakePerson('moving@example.invalid');
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    type(root, 'form input[type="email"]', emailOf(holder));
    await quiet(harness);
    find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    expect(root.textContent).toContain('This address already belongs to a customer.');

    // "Open customer" leads to the holder; the unsaved address is discarded on the way.
    const opening = TestBed.inject(Router).navigateByUrl('/customers/' + holder.id);
    for (let round = 0; round < 3; round += 1) {
      harness.fixture.detectChanges();
      await new Promise(resolve => setTimeout(resolve));
    }
    button(find(root, 'dialog[open]'), 'Discard changes').click();
    await expect(opening).resolves.toBe(true);
    await quiet(harness);
    expect(find<HTMLInputElement>(root, 'form input[type="email"]').value).toBe(emailOf(holder));
    expect(find(root, '.facts').textContent).not.toContain(emailOf(holder));
    expect(root.textContent).not.toContain('This address already belongs to a customer.');
    expect(root.querySelector('bx-alert')).toBeNull();
  });

  it('keeps the input after a save that failed and sends it again on "Try again"', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const guest = await fakePerson('retry@example.invalid');
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const edit = jest.spyOn(api, 'edit').mockReturnValueOnce(throwError(() => new ApiError(500)));
    const one = jest.spyOn(api, 'one');
    type(root, LAST_NAME, 'Name111');
    await quiet(harness);
    submit(root);
    await quiet(harness);
    expect(root.textContent).toContain('The change could not be saved');
    expect(typed(root, LAST_NAME)).toBe('Name111');
    // Nothing is read again, so nothing replaces the form.
    expect(one).not.toHaveBeenCalled();
    expect(() => button(root, 'Reload')).toThrow();

    button(root, 'Try again').click();
    await quiet(harness);
    expect(edit).toHaveBeenCalledTimes(2);
    expect(root.querySelector('bx-alert')).toBeNull();
    expect((await firstValueFrom(api.one(guest.id))).mainPerson?.lastName).toBe('Name111');
  });

  it('blocks the save after a change elsewhere and asks before a reload throws the input away', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const guest = await fakePerson('stale@example.invalid', { firstName: 'Ada' });
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    await firstValueFrom(api.edit(guest, { mainPerson: { lastName: 'Elsewhere' } }));
    type(root, LAST_NAME, 'Name222');
    await quiet(harness);
    submit(root);
    await quiet(harness);
    expect(root.textContent).toContain('This customer has changed. Reload before continuing.');
    expect(button(find(root, 'form'), 'Save changes').disabled).toBe(true);
    expect(() => button(root, 'Try again')).toThrow();
    const edit = jest.spyOn(api, 'edit');
    submit(root);
    await quiet(harness);
    expect(edit).not.toHaveBeenCalled();

    button(root, 'Reload').click();
    await rounds(harness);
    expect(find(root, 'dialog[open]').textContent).toContain('Discard unsaved changes?');
    expect(find(root, 'dialog[open]').textContent).toContain(
      'Your changes to this customer have not been saved yet.',
    );
    button(find(root, 'dialog[open]'), 'Keep editing').click();
    await quiet(harness);
    expect(typed(root, LAST_NAME)).toBe('Name222');
    expect(TestBed.inject(AdminPageLabel).value()).toBe('Ada');

    button(root, 'Reload').click();
    await rounds(harness);
    button(find(root, 'dialog[open]'), 'Discard changes').click();
    await quiet(harness);
    expect(TestBed.inject(AdminPageLabel).value()).toBe('Ada Elsewhere');
    expect(typed(root, LAST_NAME)).toBe('Elsewhere');
    expect(root.querySelector('bx-alert')).toBeNull();
    // The customer is current again, so a save is sent.
    type(root, LAST_NAME, 'Name222');
    await quiet(harness);
    submit(root);
    await quiet(harness);
    expect(edit).toHaveBeenCalledWith(expect.objectContaining({ version: 2 }), {
      mainPerson: { lastName: 'Name222' },
    });
  });

  it('says that a customer is gone when a save finds none, and offers to read again', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi) as FakePeopleApi;
    const guest = await fakePerson('gone-meanwhile@example.invalid');
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    api.people = [];
    type(root, LAST_NAME, 'Name444');
    await quiet(harness);
    submit(root);
    await quiet(harness);
    // The single answer is a 404 without a code.
    expect(find(root, 'bx-alert').textContent).toContain('This customer is no longer available.');
    expect(button(find(root, 'form'), 'Save changes').disabled).toBe(true);
    expect(typed(root, LAST_NAME)).toBe('Name444');
    button(root, 'Reload').click();
    await rounds(harness);
    button(find(root, 'dialog[open]'), 'Discard changes').click();
    await quiet(harness);
    expect(root.querySelector('form')).toBeNull();
    expect(root.textContent).toContain('This customer is no longer available.');
  });

  it('keeps what was typed while a save was on its way', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const guest = await fakePerson('typing@example.invalid', { firstName: 'Ada' });
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const answer = new Subject<PersonCustomer>();
    jest.spyOn(api, 'edit').mockReturnValueOnce(answer);
    type(root, FIRST_NAME, 'Grace');
    await quiet(harness);
    submit(root);
    await rounds(harness);
    type(root, LAST_NAME, 'Name333');
    await rounds(harness);
    answer.next({
      ...guest,
      mainPerson: guest.mainPerson && { ...guest.mainPerson, firstName: 'Grace' },
      version: 2,
    });
    answer.complete();
    await quiet(harness);
    expect(TestBed.inject(AdminPageLabel).value()).toBe('Grace');
    expect(typed(root, FIRST_NAME)).toBe('Grace');
    expect(typed(root, LAST_NAME)).toBe('Name333');
    expect(button(find(root, 'form'), 'Save changes').disabled).toBe(false);
  });

  it('shows a late refusal for one customer never on the page of another', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const first = await fakePerson('first@example.invalid');
    const second = await fakePerson('second@example.invalid');
    await harness.navigateByUrl('/customers/' + first.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const answer = new Subject<PersonCustomer>();
    jest.spyOn(api, 'edit').mockReturnValueOnce(answer);
    type(root, LAST_NAME, '+49 2133 555');
    await quiet(harness);
    submit(root);
    await rounds(harness);
    const opening = TestBed.inject(Router).navigateByUrl('/customers/' + second.id);
    await rounds(harness);
    button(find(root, 'dialog[open]'), 'Discard changes').click();
    await expect(opening).resolves.toBe(true);
    await quiet(harness);
    expect(find<HTMLInputElement>(root, 'form input[type="email"]').value).toBe(emailOf(second));
    expect(find(root, '.facts').textContent).not.toContain(emailOf(second));

    answer.error(new ApiError(409, { code: 'version_conflict' }));
    await quiet(harness);
    expect(root.querySelector('bx-alert')).toBeNull();
    type(root, LAST_NAME, '+49 2133 666');
    await quiet(harness);
    expect(button(find(root, 'form'), 'Save changes').disabled).toBe(false);
  });

  it('asks about unsaved input before an action replaces the form', async () => {
    const harness = await personTesting();
    const guest = await fakePerson('unsaved@example.invalid');
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    type(root, LAST_NAME, '+49 2133 777');
    await quiet(harness);
    button(find(root, '.actions'), 'Move to trash').click();
    await rounds(harness);
    expect(find(root, 'dialog[open]').textContent).toContain('Discard unsaved changes?');
    button(find(root, 'dialog[open]'), 'Keep editing').click();
    await quiet(harness);
    expect(root.querySelector('dialog[open]')).toBeNull();
    expect(typed(root, LAST_NAME)).toBe('+49 2133 777');

    const trash = button(find(root, '.actions'), 'Move to trash');
    trash.focus();
    trash.click();
    await rounds(harness);
    button(find(root, 'dialog[open]'), 'Discard changes').click();
    await quiet(harness);
    expect(find(root, 'dialog[open]').textContent).toContain('waits in the trash');
    expect(typed(root, LAST_NAME)).toBe('');
    // The action dialog opened after the leave question had closed, so "Cancel" gives the focus back to the action.
    button(find(root, 'dialog[open]'), 'Cancel').click();
    await quiet(harness);
    expect(document.activeElement).toBe(trash);
  });

  it('takes the message of a failed save away with the input it was about', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const guest = await fakePerson('discarded@example.invalid');
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    jest.spyOn(api, 'edit').mockReturnValueOnce(throwError(() => new ApiError(500)));
    type(root, LAST_NAME, '+49 2133 999');
    await quiet(harness);
    submit(root);
    await quiet(harness);
    expect(button(root, 'Try again').disabled).toBe(false);
    button(find(root, '.actions'), 'Move to trash').click();
    await rounds(harness);
    button(find(root, 'dialog[open]'), 'Discard changes').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'Cancel').click();
    await quiet(harness);
    // Nothing is left to send again, so nothing offers it.
    expect(root.querySelector('bx-alert')).toBeNull();
    expect(() => button(root, 'Try again')).toThrow();
  });

  it('ignores the answer of a save when the same customer was opened again in the meantime', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const first = await fakePerson('again@example.invalid');
    const second = await fakePerson('between@example.invalid');
    await harness.navigateByUrl('/customers/' + first.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const answer = new Subject<PersonCustomer>();
    jest.spyOn(api, 'edit').mockReturnValueOnce(answer);
    type(root, LAST_NAME, '+49 2133 121');
    await quiet(harness);
    submit(root);
    await rounds(harness);
    const away = TestBed.inject(Router).navigateByUrl('/customers/' + second.id);
    await rounds(harness);
    button(find(root, 'dialog[open]'), 'Discard changes').click();
    await expect(away).resolves.toBe(true);
    await quiet(harness);
    await harness.navigateByUrl('/customers/' + first.id);
    await quiet(harness);
    expect(find<HTMLInputElement>(root, 'form input[type="email"]').value).toBe(emailOf(first));
    expect(find(root, '.facts').textContent).not.toContain(emailOf(first));

    answer.error(new ApiError(409, { code: 'version_conflict' }));
    await quiet(harness);
    expect(root.querySelector('bx-alert')).toBeNull();
    type(root, LAST_NAME, '+49 2133 343');
    await quiet(harness);
    expect(button(find(root, 'form'), 'Save changes').disabled).toBe(false);
  });

  it('never puts the answer for one customer on the page that is just opening for another', async () => {
    const harness = await personTesting();
    const first = await fakePerson('closing@example.invalid');
    const second = await fakePerson('opening@example.invalid');
    await harness.navigateByUrl('/customers/' + first.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const answer = new Subject<PersonCustomer>();
    jest.spyOn(TestBed.inject(PeopleApi), 'edit').mockReturnValueOnce(answer);
    type(root, LAST_NAME, 'Name565');
    await quiet(harness);
    submit(root);
    await rounds(harness);
    const router = TestBed.inject(Router);
    // The route has changed and the page has not rendered yet.
    router.events.pipe(filter(event => event instanceof NavigationEnd)).subscribe(() => {
      answer.next({ ...first, version: 2 });
      answer.complete();
    });
    const opening = router.navigateByUrl('/customers/' + second.id);
    await rounds(harness);
    button(find(root, 'dialog[open]'), 'Discard changes').click();
    await opening;
    await quiet(harness);
    expect(find<HTMLInputElement>(root, 'form input[type="email"]').value).toBe(emailOf(second));
    expect(find(root, '.facts').textContent).not.toContain(emailOf(second));
    expect(typed(root, LAST_NAME)).toBe('');
  });

  it('reads nothing again and keeps the input when the account object is replaced', async () => {
    const harness = await personTesting();
    const guest = await fakePerson('same-session@example.invalid');
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const one = jest.spyOn(TestBed.inject(PeopleApi), 'one');
    type(root, LAST_NAME, 'Name888');
    await quiet(harness);
    const session = TestBed.inject(AdminSession);
    const me = session.me();
    if (!me) throw new Error('Missing fixture staff session');
    await session.update({ ...me });
    await quiet(harness);
    expect(one).not.toHaveBeenCalled();
    expect(typed(root, LAST_NAME)).toBe('Name888');
  });

  it('labels the stored facts of a customer in the trash without the word optional', async () => {
    const harness = await personTesting();
    const guest = await fakePerson('binned@example.invalid', {
      firstName: 'Ada',
      lastName: 'Example',
    });
    await firstValueFrom(TestBed.inject(PeopleApi).act(guest, 'trash'));
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.querySelector('form')).toBeNull();
    const labels = [...root.querySelectorAll('dl dt')].map(label => label.textContent?.trim());
    expect(labels).toEqual(expect.arrayContaining(['First name', 'Last name']));
    expect(labels.join(' ')).not.toContain('optional');
  });

  it('invites, deactivates and reactivates on the page and asks before what staff are typing is lost', async () => {
    const harness = await personTesting();
    const guest = await fakePerson('account-canary@example.invalid', { firstName: 'Ada' });
    const root = harness.fixture.nativeElement as HTMLElement;
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    const heading = document.body.appendChild(document.createElement('h1'));
    const step = async (label: string, confirm: string, state: string): Promise<void> => {
      button(find(root, '.actions'), label).click();
      await quiet(harness);
      button(find(root, 'dialog[open]'), confirm).click();
      await quiet(harness);
      expect(root.querySelector('dialog[open]')).toBeNull();
      expect(find(root, '.facts').textContent).toContain(state);
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(document.activeElement).toBe(heading);
    };
    await step('Invite to an account', 'Send invitation', 'Invited');
    expect(find(root, '.facts').textContent).toContain('Invitation mailWaiting to be sent');
    // The second mail is possible after a quarter of an hour.
    const later = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 15 * 60_000);
    await step('Invite again', 'Invite again', 'Invited');
    later.mockRestore();
    await step('Deactivate', 'Deactivate', 'Deactivated');
    await step('Reactivate', 'Reactivate', 'Invited');

    // What is typed is kept until staff say otherwise, and the revision went on with every step, so it can be saved.
    type(root, 'form input[name$="lastName"]', 'Name000');
    await quiet(harness);
    button(find(root, '.actions'), 'Invite again').click();
    await quiet(harness);
    expect(find(root, 'dialog[open]').textContent).not.toContain('Invite');
    button(find(root, 'dialog[open]'), 'Keep editing').click();
    await quiet(harness);
    expect(root.querySelector('dialog[open]')).toBeNull();
    expect(find<HTMLInputElement>(root, 'form input[name$="lastName"]').value).toBe('Name000');
    find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    expect(await firstValueFrom(TestBed.inject(PeopleApi).one(guest.id))).toMatchObject({
      mainPerson: { lastName: 'Name000' },
      version: 6,
    });
    heading.remove();
  });

  it('shows no invitation date for an account deactivated before the mail was delivered', async () => {
    const harness = await personTesting();
    const person = await fakePerson('closed@example.invalid', {
      account: 'deactivated',
      invitedAt: '2031-03-04T10:00:00+00:00',
    });
    await harness.navigateByUrl('/customers/' + person.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const terms = [...root.querySelectorAll('dt')].map(term => term.textContent?.trim());
    expect(terms).toContain('Account');
    expect(terms).not.toContain('Invitation sent');
  });

  it('says that an invitation was sent only when its mail went out', async () => {
    const harness = await personTesting();
    const invitedAt = '2031-03-04T10:00:00+00:00';
    const facts = async (
      email: string,
      invitationDelivery: PersonInvitationDelivery | null,
    ): Promise<string[]> => {
      const person = await fakePerson(email, { account: 'invited', invitedAt, invitationDelivery });
      await harness.navigateByUrl('/customers/' + person.id);
      await quiet(harness);
      return [...(harness.fixture.nativeElement as HTMLElement).querySelectorAll('dt')]
        .filter(term => term.textContent.includes('Invitation'))
        .map(term => `${term.textContent.trim()}: ${term.nextElementSibling?.textContent.trim()}`);
    };
    expect(await facts('failed@example.invalid', 'failed')).toEqual([
      'Invitation mail: Could not be sent',
    ]);
    expect(await facts('waits@example.invalid', 'queued')).toEqual([
      'Invitation mail: Waiting to be sent',
    ]);
    expect(await facts('sent@example.invalid', 'accepted')).toEqual([
      'Invitation mail: Sent',
      expect.stringMatching(/^Invitation sent: .*2031/),
    ]);
    expect(await facts('older@example.invalid', null)).toEqual([
      expect.stringMatching(/^Invitation sent: .*2031/),
    ]);
  });

  it('asks to reload when the customer changed before the invitation', async () => {
    const harness = await personTesting();
    const guest = await fakePerson('late-canary@example.invalid');
    const root = harness.fixture.nativeElement as HTMLElement;
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    await firstValueFrom(
      TestBed.inject(PeopleApi).edit(guest, { mainPerson: { firstName: 'Elsewhere' } }),
    );
    button(find(root, '.actions'), 'Invite to an account').click();
    await quiet(harness);
    const dialog = find(root, 'dialog[open]');
    // Nothing is hidden from this customer, so there is nothing to decide.
    expect(dialog.querySelector('input[type="checkbox"]')).toBeNull();
    button(dialog, 'Send invitation').click();
    await quiet(harness);
    expect(dialog.textContent).toContain('This customer has changed. Reload before continuing.');
    button(dialog, 'Reload').click();
    await quiet(harness);
    expect(TestBed.inject(AdminPageLabel).value()).toBe('Elsewhere');
  });

  it('offers the actions in one order: invite, sessions, export, and last what takes something away', async () => {
    const harness = await personTesting();
    const root = harness.fixture.nativeElement as HTMLElement;
    const offered = async (
      email: string,
      account?: ContactPerson['account'],
      trashed = false,
    ): Promise<string[]> => {
      const person = await fakePerson(email, { account });
      if (trashed) await firstValueFrom(TestBed.inject(PeopleApi).act(person, 'trash'));
      await harness.navigateByUrl('/customers/' + person.id);
      await quiet(harness);
      return [...root.querySelectorAll('.actions button')].map(it => it.textContent.trim());
    };
    expect(await offered('order-guest@example.invalid')).toEqual([
      'Invite to an account',
      'Export data',
      'Move to trash',
    ]);
    expect(await offered('order-invited@example.invalid', 'invited')).toEqual([
      'Invite again',
      'Export data',
      'Deactivate',
      'Move to trash',
    ]);
    expect(await offered('order-active@example.invalid', 'active')).toEqual([
      'End all sessions',
      'Export data',
      'Deactivate',
      'Move to trash',
    ]);
    expect(await offered('order-shut@example.invalid', 'deactivated')).toEqual([
      'Export data',
      'Reactivate',
      'Move to trash',
    ]);
    expect(await offered('order-trash@example.invalid', 'active', true)).toEqual([
      'Export data',
      'Restore',
      'Delete permanently',
    ]);
  });

  it('exports the data of a customer, also from the trash, and says why when it cannot', async () => {
    const harness = await personTesting();
    const guest = await fakePerson('export-canary@example.invalid', { firstName: 'Ada' });
    const api = TestBed.inject(PeopleApi);
    await firstValueFrom(api.act(guest, 'trash'));
    const root = harness.fixture.nativeElement as HTMLElement;
    const files = savedFiles(root);
    const asked = jest.spyOn(api, 'export');
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    button(root, 'Export data').click();
    await quiet(harness);
    expect(asked).toHaveBeenCalledWith(
      expect.objectContaining({ id: guest.id, version: 2, kind: 'person' }),
    );
    expect(files).toEqual([{ name: 'customer.json', type: 'application/json' }]);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:export');
    expect(root.querySelector('.export-refused')).toBeNull();
    expect(root.textContent).not.toContain('it is not complete');

    // Issue 3050: the file says how much is older than the address, and the page says so too.
    asked.mockReturnValueOnce(of({ leftOut: { before: '2026-12-01T10:00:00Z', records: 4 } }));
    button(root, 'Export data').click();
    await quiet(harness);
    expect(root.textContent).toMatch(/it is not complete\. Entries created before .+ \(4\)/);
    files.pop();

    asked.mockReturnValue(throwError(() => new ApiError(429, { retryAfter: 120 })));
    button(root, 'Export data').click();
    await quiet(harness);
    await settleAlerts(harness.fixture);
    expect(find(root, '.export-refused').textContent).toContain('Please try again in 2 minutes.');
    asked.mockReturnValue(throwError(() => new ApiError(503)));
    button(root, 'Export data').click();
    await quiet(harness);
    expect(find(root, '.export-refused [role="alert"]').textContent).toContain(
      'The download did not work. Please try again.',
    );
    expect(button(root, 'Export data').disabled).toBe(false);
    expect(files).toHaveLength(1);
  });

  it('asks before the file of a private customer who changed after the page was read', async () => {
    const harness = await personTesting();
    const guest = await fakePerson('before@example.invalid', { firstName: 'Ada' });
    const api = TestBed.inject(PeopleApi);
    const root = harness.fixture.nativeElement as HTMLElement;
    const files = savedFiles(root);
    await harness.navigateByUrl('/customers/' + guest.id);
    await quiet(harness);
    await firstValueFrom(
      api.edit(guest, { mainPerson: { firstName: 'Nora', email: 'after@example.invalid' } }),
    );
    const asked = jest.spyOn(api, 'export');
    button(root, 'Export data').click();
    await quiet(harness);
    expect(files).toHaveLength(0);
    const question = find(root, 'bx-person-detail > bx-dialog dialog[open]');
    expect(question.textContent).toContain('changed in the meantime');
    expect(question.textContent).toContain('Export the data of Nora');
    expect(question.textContent).toContain('after@example.invalid');
    expect(question.textContent).toContain('The file contains the data stored about Nora');
    // Issue 3050: and once more behind the question, this time into a company with colleagues to come.
    await firstValueFrom(
      api.edit(
        { id: guest.id, version: guest.version + 1 },
        { kind: 'company', companyName: 'Acme GmbH' },
      ),
    );
    button(question, 'Export data').click();
    await quiet(harness);
    expect(files).toHaveLength(0);
    const again = find(root, 'bx-person-detail > bx-dialog dialog[open]');
    expect(again.textContent).toContain('the only contact person of the company (1)');
    expect(again.textContent).not.toContain('the data stored about');
    button(again, 'Export data').click();
    await quiet(harness);
    expect(asked.mock.calls.map(([one]) => [one.id, one.version, one.kind])).toEqual([
      [guest.id, guest.version, 'person'],
      [guest.id, guest.version + 1, 'person'],
      [guest.id, guest.version + 2, 'company'],
    ]);
    expect(files).toHaveLength(1);
  });

  it('leaves the export of the next customer free, and names the customer whose export failed', async () => {
    const harness = await personTesting();
    const first = await fakePerson('first-export@example.invalid', { firstName: 'Ada' });
    const second = await fakePerson('second-export@example.invalid');
    const root = harness.fixture.nativeElement as HTMLElement;
    const toast = jest.spyOn(TestBed.inject(ToastService), 'show');
    const answer = new Subject<unknown>();
    jest.spyOn(TestBed.inject(PeopleApi), 'export').mockReturnValue(answer);
    await harness.navigateByUrl('/customers/' + first.id);
    await quiet(harness);
    button(root, 'Export data').click();
    await rounds(harness);
    await harness.navigateByUrl('/customers/' + second.id);
    await rounds(harness);
    expect(button(root, 'Export data').disabled).toBe(false);

    answer.error(new ApiError(503));
    await quiet(harness);
    expect(root.querySelector('.export-refused')).toBeNull();
    expect(toast.mock.calls.map(([text]) => text)).toEqual([
      'Ada: The download did not work. Please try again.',
    ]);
  });

  it('ends the sessions of a customer with an account after a question, and offers it for nobody else', async () => {
    const harness = await personTesting();
    const guest = await fakePerson('guest-canary@example.invalid');
    const member = await fakePerson('member-canary@example.invalid', {
      account: 'active',
      firstName: 'Ada',
    });
    const root = harness.fixture.nativeElement as HTMLElement;
    // An invited customer would lose the invitation, a deactivated one has no session.
    const invited = await fakePerson('invited@example.invalid', { account: 'invited' });
    const shut = await fakePerson('shut@example.invalid', { account: 'deactivated' });
    for (const { id } of [guest, invited, shut]) {
      await harness.navigateByUrl('/customers/' + id);
      await quiet(harness);
      expect(find(root, '.actions').textContent).not.toContain('End all sessions');
    }

    await harness.navigateByUrl('/customers/' + member.id);
    await quiet(harness);
    const end = jest.spyOn(TestBed.inject(PeopleApi), 'endSessions');
    button(find(root, '.actions'), 'End all sessions').click();
    await quiet(harness);
    const dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain('End all sessions of Ada?');
    expect(dialog.textContent).toContain('signs in again with the same password');
    expect(end).not.toHaveBeenCalled();

    button(dialog, 'End all sessions').click();
    await quiet(harness);
    expect(end).toHaveBeenCalledWith(member.id, expect.any(String));
    expect(root.querySelector('dialog[open]')).toBeNull();
    expect(TestBed.inject(ToastService).toasts().at(-1)).toMatchObject({
      message: 'All sessions of Ada have ended.',
      kind: 'success',
    });
    expect(TestBed.inject(Router).url).not.toContain('canary');
  });

  it('ends the password question of ending sessions when the page is left', async () => {
    const harness = await personTesting();
    const member = await fakePerson('member-canary@example.invalid', { account: 'active' });
    const root = harness.fixture.nativeElement as HTMLElement;
    await harness.navigateByUrl('/customers/' + member.id);
    await quiet(harness);
    button(find(root, '.actions'), 'End all sessions').click();
    await quiet(harness);
    // A remembered staff session is asked for its password by the frame, outside this page.
    const confirmation = TestBed.inject(PasswordConfirmation);
    const asked = confirmation.request(() => TestBed.inject(AdminSession).generation());
    await harness.navigateByUrl('/customers');
    await quiet(harness);
    await expect(asked).resolves.toBe(false);
    expect(confirmation.open()).toBe(false);
  });

  it('says what happened to the first customer when the answer of ending sessions comes after the page moved on', async () => {
    const harness = await personTesting();
    const first = await fakePerson('first-canary@example.invalid', {
      account: 'active',
      firstName: 'Ada',
    });
    const second = await fakePerson('second-canary@example.invalid', {
      account: 'active',
      firstName: 'Bea',
    });
    const root = harness.fixture.nativeElement as HTMLElement;
    await harness.navigateByUrl('/customers/' + first.id);
    await quiet(harness);
    const answer = new Subject<null>();
    const end = jest.spyOn(TestBed.inject(PeopleApi), 'endSessions').mockReturnValue(answer);
    button(find(root, '.actions'), 'End all sessions').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'End all sessions').click();
    await rounds(harness);
    expect(end).toHaveBeenCalledWith(first.id, expect.any(String));

    await harness.navigateByUrl('/customers/' + second.id);
    await rounds(harness);
    expect(root.querySelector('dialog[open]')).toBeNull();
    answer.next(null);
    answer.complete();
    await quiet(harness);
    // The page stays with the second customer; the person hears what happened to the first.
    expect(TestBed.inject(AdminPageLabel).value()).toBe('Bea');
    expect(TestBed.inject(ToastService).toasts().at(-1)).toMatchObject({
      message: 'All sessions of Ada have ended.',
      kind: 'success',
    });
    // The question for the second customer starts clean and is not held by the first request.
    button(find(root, '.actions'), 'End all sessions').click();
    await quiet(harness);
    const dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain('End all sessions of Bea?');
    expect(dialog.querySelector('bx-alert')).toBeNull();
    expect(button(dialog, 'End all sessions').disabled).toBe(false);
  });

  it('names the customer in the refusal of ending sessions that comes after the page moved on', async () => {
    const harness = await personTesting();
    const first = await fakePerson('first-canary@example.invalid', {
      account: 'active',
      firstName: 'Ada',
    });
    const second = await fakePerson('second-canary@example.invalid', { account: 'active' });
    const root = harness.fixture.nativeElement as HTMLElement;
    await harness.navigateByUrl('/customers/' + first.id);
    await quiet(harness);
    const answer = new Subject<null>();
    jest.spyOn(TestBed.inject(PeopleApi), 'endSessions').mockReturnValue(answer);
    button(find(root, '.actions'), 'End all sessions').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'End all sessions').click();
    await rounds(harness);
    await harness.navigateByUrl('/customers/' + second.id);
    await rounds(harness);

    answer.error(new ApiError(409, { code: 'state_conflict' }));
    await quiet(harness);
    expect(root.querySelector('dialog[open]')).toBeNull();
    expect(TestBed.inject(ToastService).toasts().at(-1)).toMatchObject({
      message: 'Ada: This customer has changed. Reload before continuing.',
      kind: 'error',
    });
  });

  it('cannot dismiss the question of ending sessions while the request runs', async () => {
    const harness = await personTesting();
    const member = await fakePerson('member-canary@example.invalid', { account: 'active' });
    const root = harness.fixture.nativeElement as HTMLElement;
    await harness.navigateByUrl('/customers/' + member.id);
    await quiet(harness);
    const answer = new Subject<null>();
    jest.spyOn(TestBed.inject(PeopleApi), 'endSessions').mockReturnValue(answer);
    button(find(root, '.actions'), 'End all sessions').click();
    await quiet(harness);
    const dialog = find<HTMLDialogElement>(root, 'dialog[open]');
    button(dialog, 'End all sessions').click();
    await quiet(harness);

    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    find<HTMLButtonElement>(dialog, 'header button').click();
    // The second Escape: the browser closes without asking.
    dialog.close();
    await quiet(harness);
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(button(dialog, 'Cancel').disabled).toBe(true);

    answer.next(null);
    answer.complete();
    await quiet(harness);
    expect(dialog.hasAttribute('open')).toBe(false);
  });

  it('keeps the question open and says why when the sessions could not be ended', async () => {
    const harness = await personTesting();
    const member = await fakePerson('member-canary@example.invalid', { account: 'active' });
    const root = harness.fixture.nativeElement as HTMLElement;
    await harness.navigateByUrl('/customers/' + member.id);
    await quiet(harness);
    const end = jest
      .spyOn(TestBed.inject(PeopleApi), 'endSessions')
      .mockReturnValue(throwError(() => new ApiError(409, { code: 'state_conflict' })));
    button(find(root, '.actions'), 'End all sessions').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'End all sessions').click();
    await quiet(harness);
    expect(find(root, 'dialog[open]').textContent).toContain(
      'This customer has changed. Reload before continuing.',
    );
    // A customer who is gone answers 404 without a code.
    end.mockReturnValue(throwError(() => new ApiError(404)));
    button(find(root, 'dialog[open]'), 'End all sessions').click();
    await quiet(harness);
    expect(find(root, 'dialog[open]').textContent).toContain(
      'This customer is no longer available.',
    );
  });

  it('keeps the edited kind and name and allows saving when the same read emits again', async () => {
    const harness = await personTesting();
    const company = await fakePerson('kind-late@example.invalid', { companyName: 'Office Ltd' });
    const answers = new Subject<PersonCustomer>();
    jest.spyOn(TestBed.inject(PeopleApi), 'one').mockReturnValueOnce(answers);
    await harness.navigateByUrl('/customers/' + company.id);
    answers.next(company);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const select = find<HTMLSelectElement>(root, '.kind-field select');
    select.value = 'person';
    select.dispatchEvent(new Event('change'));
    await quiet(harness);
    type(root, FIRST_NAME, 'Ada');
    await quiet(harness);
    expect(select.value).toBe('person');

    answers.next({ ...company, companyName: 'Office GmbH', version: company.version + 1 });
    answers.complete();
    await quiet(harness);
    expect(find(root, '.kind-field select')).toBe(select);
    expect(select.value).toBe('person');
    expect(typed(root, FIRST_NAME)).toBe('Ada');
    expect(button(find(root, 'form'), 'Save changes').disabled).toBe(false);
  });

  it('keeps one kind selector, and cancelling the question makes the company one again', async () => {
    const harness = await personTesting();
    const company = await fakePerson('kind@example.invalid', {
      companyName: 'Acme GmbH',
      lastName: 'Lovelace',
    });
    await harness.navigateByUrl('/customers/' + company.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const select = find<HTMLSelectElement>(root, '.kind-field select');
    expect(find(root, 'form fieldset bx-form-field:first-child select')).toBe(select);
    const choose = async (kind: string): Promise<void> => {
      select.value = kind;
      select.dispatchEvent(new Event('change'));
      await quiet(harness);
    };
    const cancel = async (): Promise<void> => {
      button(find(root, 'dialog[open]'), 'Cancel').click();
      await quiet(harness);
    };
    const save = async (): Promise<void> => {
      find(root, 'form.form').dispatchEvent(new Event('submit', { cancelable: true }));
      await quiet(harness);
    };

    await choose('person');
    expect(find(root, '.kind-field select')).toBe(select);
    await save();
    await cancel();
    expect(select.value).toBe('company');
    expect(document.activeElement).toBe(select);

    await choose('person');
    type(root, 'form.form input[name$="lastName"]', 'Byron');
    await quiet(harness);
    await save();
    await cancel();
    expect(select.value).toBe('company');
    expect(find<HTMLInputElement>(root, 'form.form input[name$="lastName"]').value).toBe('Byron');
    expect(find<HTMLInputElement>(root, 'form.form input[name$="companyName"]').value).toBe(
      'Acme GmbH',
    );
  });

  it.each([
    ['customers.delete', 'Remove contact person', 'Invite to an account'],
    ['customers.invite', 'Invite to an account', 'Remove contact person'],
  ])('offers with reading and %s alone what that right allows', async (right, offered, not) => {
    const harness = await personTesting();
    const company = await fakePerson('rights@example.invalid', {
      companyName: 'Acme GmbH',
      lastName: 'Lovelace',
    });
    const session = TestBed.inject(AdminSession);
    const me = session.me();
    if (!me) throw new Error('no session');
    await session.update({ ...me, permissions: ['customers.read', right] });
    await harness.navigateByUrl('/customers/' + company.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.querySelector('form.form')).toBeNull();
    if (right === 'customers.delete') {
      find(root, '.contact bx-table tbody bx-menu-button button').click();
      await quiet(harness);
    }
    expect(button(root, offered).disabled).toBe(false);
    const names = [...root.querySelectorAll('button')]
      .filter(found => !found.closest('dialog'))
      .map(found => found.textContent?.trim());
    expect(names).not.toContain(not);
    button(root, offered).click();
    await quiet(harness);
    expect(root.querySelector('dialog[open]')).not.toBeNull();
  });
});
