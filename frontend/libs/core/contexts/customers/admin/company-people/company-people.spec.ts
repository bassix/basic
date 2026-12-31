import { TestBed } from '@angular/core/testing';
import { ApiError } from '@basic/api';
import { PeopleApi } from '@basic/contexts/customers/api';
import { firstValueFrom, throwError } from 'rxjs';

import { find } from '../../../../testing/dom';
import { accountTarget, personActions, personRows, personState } from '../person-data';
import { button, fakePerson, personTesting, quiet, type } from '../person-testing';

it('keeps company and personal contacts separate and changes the main contact under one version', async () => {
  const harness = await personTesting();
  const api = TestBed.inject(PeopleApi);
  const customer = await fakePerson('first@example.invalid', {
    companyName: 'Workshop Ltd',
    lastName: 'First',
  });
  await harness.navigateByUrl('/customers/' + customer.id);
  await quiet(harness);
  const root = harness.fixture.nativeElement as HTMLElement;
  const section = find(root, 'bx-company-people');
  const expectSecondFocused = async (): Promise<void> => {
    await new Promise(resolve => setTimeout(resolve));
    await new Promise(resolve => setTimeout(resolve));
    expect(document.activeElement).toBe(button(find(section, 'tbody'), 'Second'));
  };
  const submit = async (form: HTMLElement): Promise<void> => {
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
  };
  button(section, 'Add contact person').click();
  await quiet(harness);
  const add = find(section, 'dialog[open]');
  expect(button(add, 'Add contact person').type).toBe('submit');
  expect(add.textContent).toContain('Function (optional)');
  expect(add.textContent).toContain('E-mail address (optional)');
  expect(add.textContent).toContain('Enter a last name or an e-mail address.');
  expect(find(section, 'tbody td[data-wide] .address').textContent).toBe('first@example.invalid');
  expect(find(section, 'thead th[data-wide]').textContent).toContain('E-mail address');
  expect(find(section, 'thead th:last-child').getAttribute('data-width')).toBe('menu');
  expect(document.activeElement).toBe(find(add, 'input'));
  type(add, 'input[name$="lastName"]', 'Second');
  type(add, 'input[name$="function"]', 'Workshop');
  await submit(find(add, 'form'));
  await expectSecondFocused();
  expect(find(section, 'tbody').textContent).toContain('Workshop');
  expect(find<HTMLSelectElement>(root, '.kind-field select').disabled).toBe(true);
  expect(root.textContent).not.toContain('Invite to an account');
  const second = (await firstValueFrom(api.persons(customer.id))).items[1];
  if (!second) throw new Error('Second contact is missing.');
  button(find(section, 'tbody'), 'Second').click();
  await quiet(harness);
  const edit = find(section, 'dialog[open]');
  expect(edit.querySelector('select option[value=""]:not(:disabled)')).toBeNull();
  const personal = find(edit, 'bx-person-contacts');
  button(personal, 'Add contact detail').click();
  await quiet(harness);
  type(personal, 'input[type="tel"]', '+49 2133 123');
  for (const action of ['escape', 'cancel']) {
    if (action === 'escape') {
      find(personal, 'dialog[open]').dispatchEvent(new Event('cancel', { cancelable: true }));
    } else {
      button(personal, 'Cancel').click();
    }
    await quiet(harness);
    button(root, 'Keep editing').click();
    await quiet(harness);
    expect(find<HTMLInputElement>(personal, 'input[type="tel"]').value).toBe('+49 2133 123');
  }
  type(edit, 'input[name$="function"]', 'Purchasing');
  jest.spyOn(api, 'persons').mockReturnValueOnce(throwError(() => new ApiError(503, {})));
  await submit(find(personal, 'form'));
  expect(button(edit, 'Save changes').disabled).toBe(true);
  button(edit, 'Try again').click();
  await quiet(harness);
  expect(find<HTMLInputElement>(edit, 'input[name$="function"]').value).toBe('Purchasing');
  expect(button(edit, 'Save changes').disabled).toBe(false);
  expect(find(personal, 'tbody').textContent).toContain('+49 2133 123');
  expect(find(root, 'bx-person-detail > bx-person-contacts').textContent).not.toContain(
    '+49 2133 123',
  );
  expect((await firstValueFrom(api.contacts(customer.id))).items).toMatchObject([
    { personId: second.id },
  ]);
  const change = jest.spyOn(api, 'editPerson');
  await submit(find(edit, 'form'));
  expect(change).toHaveBeenCalledWith(expect.objectContaining({ version: 3 }), second.id, {
    function: 'Purchasing',
  });
  await expectSecondFocused();
  const row = find(section, 'tbody tr:nth-child(2)');
  find(row, 'bx-menu-button button').click();
  await quiet(harness);
  button(row, 'Make main contact').click();
  await quiet(harness);
  expect(find(section, 'tbody tr').textContent).toContain('Purchasing');
  expect(find(section, 'tbody tr').textContent).toContain('Main contact');
  expect(await firstValueFrom(api.one(customer.id))).toMatchObject({
    version: 5,
    mainPerson: { id: second.id },
  });
  button(find(section, 'tbody'), 'Second').click();
  await quiet(harness);
  change.mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'version_conflict' })));
  const stale = find(section, 'dialog[open]');
  type(stale, 'input[name$="function"]', 'Draft');
  await submit(find(stale, 'form'));
  expect(find<HTMLInputElement>(stale, 'input[name$="function"]').value).toBe('Draft');
  expect(stale.textContent).toContain('This customer has changed.');
  expect(button(stale, 'Save changes').disabled).toBe(true);
});

it('keeps the existing account on its own person after promotion and allows clearing a function', async () => {
  const harness = await personTesting();
  const api = TestBed.inject(PeopleApi);
  const customer = await fakePerson('holder@example.invalid', {
    companyName: 'Studio Ltd',
    account: 'active',
  });
  const second = await firstValueFrom(
    api.addPerson(customer, { lastName: 'Second', function: 'Studio' }),
  );
  await firstValueFrom(api.makeMain({ ...customer, version: second.version }, second.id));
  await harness.navigateByUrl('/customers/' + customer.id);
  await quiet(harness);
  const root = harness.fixture.nativeElement as HTMLElement;
  if (!customer.mainPerson) throw new Error('Missing holder.');
  const page = await firstValueFrom(
    api.page({ page: 1, size: 25, view: 'account', search: 'Studio Ltd' }),
  );
  const [entry] = page.items;
  if (!entry?.accountHolder) throw new Error('Missing directory account holder.');
  const row = {
    ...entry,
    accountHolder: { ...entry.accountHolder, lastLoginAt: '2026-12-01T10:00:00Z' },
  };
  expect(row.mainPerson?.id).toBe(second.id);
  expect(personState(row)).toBe('active');
  expect(personActions(row, true, true)).toEqual(['deactivate', 'trash']);
  expect(accountTarget(row).personId).toBe(customer.mainPerson.id);
  expect(
    personRows(
      [row],
      key => key,
      locale => locale,
    )[0],
  ).toMatchObject({
    lastLogin: row.accountHolder.lastLoginAt,
  });
  const section = find(root, '.contact');
  expect(button(section, 'End all sessions').disabled).toBe(false);
  expect(button(section, 'Deactivate').disabled).toBe(false);
  expect(section.textContent).toContain('holder@example.invalid');
  expect(section.textContent).not.toContain('Invite to an account');
  button(find(section, 'tbody'), 'Second').click();
  await quiet(harness);
  const edit = find(section, 'dialog[open]');
  type(edit, 'input[name$="function"]', '');
  find(edit, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
  await quiet(harness);
  expect((await firstValueFrom(api.one(customer.id))).mainPerson).toMatchObject({
    id: second.id,
    function: null,
    account: null,
  });
  button(section, 'Deactivate').click();
  await quiet(harness);
  button(find(root, 'dialog[open]'), 'Deactivate').click();
  await quiet(harness);
  expect((await firstValueFrom(api.persons(customer.id))).items).toMatchObject([
    { id: second.id, main: true, account: null },
    { id: customer.mainPerson?.id, main: false, account: 'deactivated' },
  ]);
});
