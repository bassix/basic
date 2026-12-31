import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NavigationEnd, Router } from '@angular/router';
import { ApiError, OperatorApi } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  PeopleApi,
  type PersonAddressBook,
  type PersonPostal,
} from '@basic/contexts/customers/api';
import type { FakePeopleApi } from '@basic/contexts/customers/api/fake';
import { filter, firstValueFrom, of, Subject, throwError } from 'rxjs';

import { fieldLocks, find } from '../../../../testing/dom';
import { button, emailOf, fakePerson, personTesting, quiet, rounds, type } from '../person-testing';

import { PersonAddresses } from './person-addresses';

const HOME: PersonPostal = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  company: '',
  street: 'Home Street 1',
  line2: '',
  postalCode: '41542',
  city: 'Dormagen',
  region: '',
  country: 'DE',
  phone: '',
};

/** Opens "Add address" and fills what is required. */
async function fill(
  harness: Awaited<ReturnType<typeof personTesting>>,
  book: HTMLElement,
): Promise<HTMLElement> {
  button(book, 'Add address').click();
  await quiet(harness);
  const dialog = find(book, 'bx-dialog');
  const inputs = [...dialog.querySelectorAll('input')];
  for (const [index, value] of [
    [1, 'Lovelace'],
    [3, 'Work Road 2'],
    [5, '41542'],
    [6, 'Dormagen'],
  ] as const) {
    const input = inputs.at(index);
    if (!input) throw new Error('no field');
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }
  await quiet(harness);
  return dialog;
}
const submitIn = (dialog: HTMLElement): boolean =>
  find(dialog, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
const lastToast = (): unknown => TestBed.inject(ToastService).toasts().at(-1);
const macrotask = (): Promise<void> => new Promise(resolve => setTimeout(resolve));

type Prepare = (api: FakePeopleApi, id: string) => unknown;

async function open(prepare: Prepare = () => undefined) {
  const harness = await personTesting();
  const person = await fakePerson('book@example.invalid', { firstName: 'Ada' });
  const api = TestBed.inject(PeopleApi) as FakePeopleApi;
  await prepare(api, person.id);
  await harness.navigateByUrl('/customers/' + person.id);
  await quiet(harness);
  const root = harness.fixture.nativeElement as HTMLElement;
  return { harness, api, person, root, book: find(root, 'bx-person-addresses') };
}

describe('address book of a customer of the person model', () => {
  it('starts a new address in the operator country even on an English site', async () => {
    const { harness, book } = await open(() => {
      jest.spyOn(TestBed.inject(OperatorApi), 'get').mockReturnValue(
        of({
          legalName: 'Office',
          tradeName: null,
          contacts: {},
          address: {
            countryCode: 'DE',
            street: 'Main',
            houseNumber: '1',
            addressSuffix: null,
            region: null,
            city: 'Bonn',
            postalCode: '53111',
          },
        }),
      );
    });
    button(book, 'Add address').click();
    await quiet(harness);
    expect(document.activeElement).toBe(find(book, 'dialog[open] form input'));
    expect(find<HTMLSelectElement>(book, 'dialog[open] select').value).toBe('DE');
  });

  it('keeps the previous country default when operator details are unavailable', async () => {
    const { harness, book } = await open(() => {
      jest
        .spyOn(TestBed.inject(OperatorApi), 'get')
        .mockReturnValue(throwError(() => new ApiError(503)));
    });
    button(book, 'Add address').click();
    await quiet(harness);
    expect(find<HTMLSelectElement>(book, 'dialog[open] select').value).toBe('GB');
  });

  it('keeps the account explanation when the customer can already sign in', async () => {
    const harness = await personTesting();
    const person = await fakePerson('member@example.invalid', { account: 'active' });
    await firstValueFrom(TestBed.inject(PeopleApi).addAddress(person, HOME));
    await harness.navigateByUrl('/customers/' + person.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    button(find(root, '.actions'), 'Share with customer').click();
    await quiet(harness);
    const dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain('What you share appears in the customer’s account.');
    expect(dialog.textContent).not.toContain('no account yet');
  });

  it('adds an address, marks it as not shared and shares it', async () => {
    const { harness, api, person, root, book } = await open();
    expect(book.textContent).toContain('This customer has no saved addresses.');

    button(book, 'Add address').click();
    await quiet(harness);
    const form = find(book, 'form');
    const inputs = [...form.querySelectorAll('input')];
    expect(inputs.map(input => input.value)).toEqual(['Ada', '', '', '', '', '', '', '', '']);
    const add = jest.spyOn(api, 'addAddress');
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    expect(add).not.toHaveBeenCalled();

    for (const [index, value] of [
      [1, 'Lovelace'],
      [3, ' Home Street 1 '],
      [5, '41542'],
      [6, 'Dormagen'],
    ] as const) {
      const input = inputs.at(index);
      if (!input) throw new Error('no field');
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    await quiet(harness);
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    // The site of the test has no main language: the country of the default one is preselected.
    expect(add).toHaveBeenCalledWith({ id: person.id, version: 1 }, { ...HOME, country: 'GB' });
    expect(book.textContent).toContain('Default for billing');
    expect(book.textContent).toContain('Default for shipping');
    expect(book.textContent).toContain('Not shared');

    button(
      find(harness.fixture.nativeElement as HTMLElement, '.actions'),
      'Share with customer',
    ).click();
    await quiet(harness);
    const share = jest.spyOn(api, 'share');
    const dialog = find(book, 'bx-dialog:last-of-type');
    expect(dialog.textContent).toContain('Ada has no account yet');
    button(dialog, 'Share with customer').click();
    await quiet(harness);
    expect(share).toHaveBeenCalledWith(
      { id: person.id, version: 2 },
      {
        personIds: [person.mainPerson?.id],
        company: false,
        addressIds: [expect.any(String)],
        contactIds: [],
      },
    );
    expect(book.textContent).not.toContain('Not shared');
    await new Promise(resolve => setTimeout(resolve));
    expect(document.activeElement?.closest('li')?.textContent).toContain('Home Street 1');
    expect(root.textContent).toContain('Ada');

    // The page took the new revision over: saving the customer names it.
    const edit = jest.spyOn(api, 'edit');
    type(root, 'form input[name$="lastName"]', 'Name000');
    await quiet(harness);
    find(root, 'form.form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    expect(edit).toHaveBeenCalledWith(expect.objectContaining({ version: 3 }), {
      mainPerson: { lastName: 'Name000' },
    });
  });

  it('keeps an unsaved change of the customer while the book is written', async () => {
    const { harness, api, root, book } = await open(async (api, id) => {
      await firstValueFrom(api.addAddress({ id, version: 1 }, HOME));
      await firstValueFrom(api.addAddress({ id, version: 2 }, { ...HOME, street: 'Work Road 2' }));
    });
    type(root, 'form input[name$="lastName"]', 'Name111');
    await quiet(harness);
    const choose = jest.spyOn(api, 'defaultAddress');
    button(book, 'Use for billing').click();
    await quiet(harness);
    expect(choose).toHaveBeenCalledWith(
      expect.objectContaining({ version: 3 }),
      expect.any(String),
      'billing',
    );
    expect(find<HTMLInputElement>(root, 'form input[name$="lastName"]').value).toBe('Name111');
  });

  it('sends nothing on a newer revision after a 409 until the user reloaded', async () => {
    const { harness, api, person, book } = await open(async (api, id) => {
      await firstValueFrom(api.addAddress({ id, version: 1 }, HOME));
    });
    button(
      find(harness.fixture.nativeElement as HTMLElement, '.actions'),
      'Share with customer',
    ).click();
    await quiet(harness);
    const dialog = find(book, 'bx-dialog:last-of-type');
    // Somebody else changes the last name while the dialog is open.
    await firstValueFrom(
      api.edit({ id: person.id, version: 2 }, { mainPerson: { lastName: 'Elsewhere' } }),
    );
    const share = jest.spyOn(api, 'share');
    button(dialog, 'Share with customer').click();
    await quiet(harness);
    expect(share).toHaveBeenCalledTimes(1);
    expect(dialog.textContent).toContain('changed elsewhere');
    expect(button(dialog, 'Share with customer').disabled).toBe(true);
    button(dialog, 'Share with customer').click();
    await quiet(harness);
    expect(share).toHaveBeenCalledTimes(1);
    expect(button(book, 'Add address').disabled).toBe(true);

    button(dialog, 'Reload').click();
    await quiet(harness);
    const fresh = find(harness.fixture.nativeElement as HTMLElement, 'bx-person-addresses');
    button(
      find(harness.fixture.nativeElement as HTMLElement, '.actions'),
      'Share with customer',
    ).click();
    await quiet(harness);
    const again = find(fresh, 'bx-dialog:last-of-type');
    expect(again.textContent).toContain('Elsewhere');
    button(again, 'Share with customer').click();
    await quiet(harness);
    expect(share).toHaveBeenLastCalledWith(
      { id: person.id, version: 3 },
      expect.objectContaining({ personIds: [person.mainPerson?.id] }),
    );
  });

  it('shows in full what a share gives the customer', async () => {
    const { harness, book } = await open(async (api, id) => {
      await firstValueFrom(
        api.addAddress(
          { id, version: 1 },
          { ...HOME, company: 'Engines Ltd', line2: 'Second floor', phone: '+49 1' },
        ),
      );
    });
    button(
      find(harness.fixture.nativeElement as HTMLElement, '.actions'),
      'Share with customer',
    ).click();
    await quiet(harness);
    const dialog = find(book, 'bx-dialog:last-of-type');
    for (const shown of [
      'Name',
      'Ada',
      'Engines Ltd',
      'Home Street 1',
      'Second floor',
      '41542 Dormagen',
      'Germany',
      '+49 1',
    ])
      expect(dialog.textContent).toContain(shown);
  });

  it('stays busy until the new book is there and moves the focus to the next address', async () => {
    const { harness, api, book } = await open(async (api, id) => {
      await firstValueFrom(api.addAddress({ id, version: 1 }, HOME));
      await firstValueFrom(api.addAddress({ id, version: 2 }, { ...HOME, street: 'Work Road 2' }));
    });
    const read = new Subject<PersonAddressBook>();
    const items = (api.books.values().next().value ?? []).slice(1);
    jest.spyOn(api, 'addresses').mockReturnValue(read);
    button(book, 'Remove').click();
    await quiet(harness);
    button(book, 'Remove address').click();
    await quiet(harness);
    expect(button(book, 'Add address').disabled).toBe(true);
    read.next({ items, total: 1, max: 50, shareMax: 200, version: 4 });
    read.complete();
    await quiet(harness);
    await new Promise(resolve => setTimeout(resolve));
    expect(button(book, 'Add address').disabled).toBe(false);
    expect(document.activeElement?.getAttribute('role')).toBe('heading');
    expect(book.textContent).not.toContain('changed elsewhere');
  });

  it('moves the focus to the added, the edited and the chosen address', async () => {
    const { harness, book } = await open(async (api, id) => {
      await firstValueFrom(api.addAddress({ id, version: 1 }, HOME));
    });
    const focused = async (): Promise<string | null | undefined> => {
      await quiet(harness);
      await new Promise(resolve => setTimeout(resolve));
      return document.activeElement?.closest('li')?.textContent;
    };
    const submit = (): boolean =>
      find(find(book, 'bx-dialog'), 'form').dispatchEvent(
        new Event('submit', { cancelable: true }),
      );

    button(book, 'Add address').click();
    await quiet(harness);
    const form = find(find(book, 'bx-dialog'), 'form');
    const inputs = [...form.querySelectorAll('input')];
    for (const [index, value] of [
      [1, 'Lovelace'],
      [3, 'Work Road 2'],
      [5, '41542'],
      [6, 'Dormagen'],
    ] as const) {
      const input = inputs.at(index);
      if (!input) throw new Error('no field');
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    await quiet(harness);
    submit();
    expect(await focused()).toContain('Work Road 2');

    button(book, 'Edit').click();
    await quiet(harness);
    submit();
    expect(await focused()).toContain('Home Street 1');

    button(book, 'Use for billing').click();
    expect(await focused()).toContain('Work Road 2');
  });

  it('keeps what is typed when somebody else wrote between the own write and the reload', async () => {
    const { harness, api, root, book } = await open(async (api, id) => {
      await firstValueFrom(api.addAddress({ id, version: 1 }, HOME));
      await firstValueFrom(api.addAddress({ id, version: 2 }, { ...HOME, street: 'Work Road 2' }));
    });
    type(root, 'form input[name$="lastName"]', 'Name111');
    await quiet(harness);
    const items = api.books.values().next().value ?? [];
    jest
      .spyOn(api, 'addresses')
      .mockReturnValue(of({ items, total: 2, max: 50, shareMax: 200, version: 5 }));
    const choose = jest.spyOn(api, 'defaultAddress');
    button(book, 'Use for billing').click();
    await quiet(harness);
    expect(book.textContent).toContain('changed elsewhere');
    expect(button(book, 'Reload').disabled).toBe(false);
    button(book, 'Use for shipping').click();
    await quiet(harness);
    expect(choose).toHaveBeenCalledTimes(1);
    expect(find<HTMLInputElement>(root, 'form input[name$="lastName"]').value).toBe('Name111');
  });

  it('keeps the customer form from saving again after its own 409', async () => {
    const { harness, api, person, root } = await open();
    await firstValueFrom(
      api.edit({ id: person.id, version: 1 }, { mainPerson: { lastName: 'Elsewhere' } }),
    );
    const edit = jest.spyOn(api, 'edit');
    type(root, 'form input[name$="lastName"]', 'Name111');
    await quiet(harness);
    find(root, 'form.form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    find(root, 'form.form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    expect(edit).toHaveBeenCalledTimes(1);
    button(root, 'Reload').click();
    await rounds(harness);
    button(root, 'Discard changes').click();
    await quiet(harness);
    expect(find<HTMLInputElement>(root, 'form input[name$="lastName"]').value).toBe('Elsewhere');
  });

  it('needs no postal code where there is none', async () => {
    const { harness, api, book } = await open(async (api, id) => {
      await firstValueFrom(
        api.addAddress({ id, version: 1 }, { ...HOME, country: 'AE', postalCode: '' }),
      );
    });
    const change = jest.spyOn(api, 'changeAddress');
    button(book, 'Edit').click();
    await quiet(harness);
    find(find(book, 'bx-dialog'), 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    expect(change).toHaveBeenCalledTimes(1);
  });

  it('keeps what is typed into the customer form while addresses and the share are written', async () => {
    const { harness, api, root, book } = await open();
    const name = (): string =>
      find<HTMLInputElement>(root, 'form.form input:not([type="email"])').value;
    type(root, 'form.form input:not([type="email"])', 'Augusta');
    await quiet(harness);
    submitIn(await fill(harness, book));
    await quiet(harness);
    expect(book.querySelectorAll('li')).toHaveLength(1);
    expect(name()).toBe('Augusta');
    button(
      find(harness.fixture.nativeElement as HTMLElement, '.actions'),
      'Share with customer',
    ).click();
    await quiet(harness);
    button(find(book, 'bx-dialog:last-of-type'), 'Share with customer').click();
    await quiet(harness);
    expect(name()).toBe('Augusta');
    // The stored fields are still the old ones, so the change is sent, on the newest revision.
    const edit = jest.spyOn(api, 'edit');
    find(root, 'form.form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    expect(edit).toHaveBeenCalledWith(expect.objectContaining({ version: 3 }), {
      mainPerson: { firstName: 'Augusta' },
    });
  });

  it('locks fields and dialog while the request runs and puts the focus on a refused field', async () => {
    const { harness, api, book } = await open();
    const dialog = await fill(harness, book);
    const answer = new Subject<unknown>();
    jest.spyOn(api, 'addAddress').mockReturnValue(answer);
    submitIn(dialog);
    await rounds(harness);
    expect(fieldLocks(dialog)).not.toContain(false);
    expect(button(dialog, 'Cancel').disabled).toBe(true);
    find(dialog, 'dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
    await rounds(harness);
    expect(find<HTMLDialogElement>(dialog, 'dialog').open).toBe(true);
    answer.error(
      new ApiError(422, {
        code: 'validation',
        violations: [{ field: 'postalCode', code: 'invalid' }],
      }),
    );
    await quiet(harness);
    await macrotask();
    await macrotask();
    expect(fieldLocks(dialog)).not.toContain(true);
    expect(dialog.textContent).toContain('not valid for this country');
    expect(document.activeElement?.getAttribute('aria-invalid')).toBe('true');
  });

  it('guards a typed address on Escape, X and Cancel', async () => {
    const { harness, root, book } = await open();
    const dialog = await fill(harness, book);
    for (const way of ['Escape', 'X', 'Cancel']) {
      if (way === 'Escape')
        find(dialog, 'dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
      else if (way === 'X') find(dialog, 'header button').click();
      else button(dialog, 'Cancel').click();
      await quiet(harness);
      button(root, 'Keep editing').click();
      await quiet(harness);
      expect([...dialog.querySelectorAll('input')].map(input => input.value)).toContain(
        'Work Road 2',
      );
    }
    button(dialog, 'Cancel').click();
    await quiet(harness);
    button(root, 'Discard changes').click();
    await quiet(harness);
    expect(book.querySelector('dialog[open]')).toBeNull();
  });

  it('asks before leaving with a typed address and keeps it on "keep"', async () => {
    const { harness, root, book } = await open();
    const dialog = await fill(harness, book);
    const router = TestBed.inject(Router);
    let left = router.navigateByUrl('/customers');
    await rounds(harness);
    expect(root.textContent).toContain('have not been saved');
    button(root, 'Keep editing').click();
    expect(await left).toBe(false);
    await quiet(harness);
    expect([...dialog.querySelectorAll('input')].map(input => input.value)).toContain(
      'Work Road 2',
    );
    left = router.navigateByUrl('/customers');
    await rounds(harness);
    button(root, 'Discard changes').click();
    expect(await left).toBe(true);
  });

  it('asks before "Reload" in a dialog throws the typed address away', async () => {
    const { harness, api, person, root, book } = await open();
    const dialog = await fill(harness, book);
    await firstValueFrom(
      api.edit({ id: person.id, version: 1 }, { mainPerson: { lastName: 'Elsewhere' } }),
    );
    submitIn(dialog);
    await quiet(harness);
    expect(dialog.textContent).toContain('changed elsewhere');
    button(dialog, 'Reload').click();
    await rounds(harness);
    button(root, 'Keep editing').click();
    await quiet(harness);
    expect([...dialog.querySelectorAll('input')].map(input => input.value)).toContain(
      'Work Road 2',
    );
    button(dialog, 'Reload').click();
    await rounds(harness);
    button(root, 'Discard changes').click();
    await quiet(harness);
    expect(find<HTMLInputElement>(root, 'form.form input[name$="lastName"]').value).toBe(
      'Elsewhere',
    );
    expect(root.querySelectorAll('bx-person-addresses dialog[open]')).toHaveLength(0);
  });

  it.each([
    ['success', undefined, 'Address added.'],
    ['failure', new ApiError(500), 'could not'],
    ['missing answer', new ApiError(502), 'Result unknown.'],
  ])('reports a %s that arrives after the page was left', async (_, error, text) => {
    const { harness, api, root, book } = await open();
    const dialog = await fill(harness, book);
    const answer = new Subject<unknown>();
    jest.spyOn(api, 'addAddress').mockReturnValue(answer);
    submitIn(dialog);
    await rounds(harness);
    const left = TestBed.inject(Router).navigateByUrl('/customers');
    await rounds(harness);
    button(root, 'Discard changes').click();
    expect(await left).toBe(true);
    await quiet(harness);
    if (error) answer.error(error);
    else {
      answer.next({ id: 'x', version: 2 });
      answer.complete();
    }
    await quiet(harness);
    expect(lastToast()).toMatchObject({
      message: expect.stringContaining(text) as unknown,
      kind: error ? 'error' : 'success',
    });
  });

  it('does not lock the book of the next customer while a write for one runs', async () => {
    const { harness, api, root, book } = await open();
    const next = await fakePerson('next@example.invalid');
    const dialog = await fill(harness, book);
    jest.spyOn(api, 'addAddress').mockReturnValue(new Subject<unknown>());
    submitIn(dialog);
    await rounds(harness);
    const left = TestBed.inject(Router).navigateByUrl('/customers/' + next.id);
    await rounds(harness);
    button(root, 'Discard changes').click();
    await left;
    await rounds(harness);
    expect(button(find(root, 'bx-person-addresses'), 'Add address').disabled).toBe(false);
  });

  it('says that the result is unknown after a timeout and offers to read again', async () => {
    const { harness, api, book } = await open(async (api, id) => {
      await firstValueFrom(api.addAddress({ id, version: 1 }, HOME));
    });
    button(book, 'Remove').click();
    await quiet(harness);
    jest
      .spyOn(api, 'removeAddress')
      .mockReturnValue(throwError(() => new ApiError(0, { code: 'mutation_timeout' })));
    button(book, 'Remove address').click();
    await quiet(harness);
    expect(book.textContent).toContain('Result unknown.');
    expect(button(book, 'Reload').disabled).toBe(false);
    expect(button(book, 'Remove address').disabled).toBe(true);
  });

  it('closes an open address whose right is gone', async () => {
    const { harness, root, book } = await open();
    await fill(harness, book);
    const session = TestBed.inject(AdminSession);
    const me = session.me();
    if (!me) throw new Error('no session');
    await session.update({
      ...me,
      permissions: me.permissions.filter(permission => permission !== 'customers.write'),
    });
    await quiet(harness);
    expect(root.querySelector('dialog[open]')).toBeNull();
  });

  it('takes no share of the previous customer onto the page that is just opening', async () => {
    const { harness, person, root } = await open();
    const next = await fakePerson('opening@example.invalid');
    const addresses = harness.fixture.debugElement.query(By.directive(PersonAddresses))
      .componentInstance as PersonAddresses;
    const router = TestBed.inject(Router);
    // The route has changed and the page has not rendered yet.
    router.events.pipe(filter(event => event instanceof NavigationEnd)).subscribe(() => {
      addresses.shared.emit({ ...person, version: 2 });
    });
    await router.navigateByUrl('/customers/' + next.id);
    await quiet(harness);
    expect(find<HTMLInputElement>(root, 'form input[type="email"]').value).toBe(emailOf(next));
    expect(find(root, '.facts').textContent).not.toContain(emailOf(next));
  });

  it('leaves the second visit of a customer alone when the answer of the first arrives', async () => {
    const { harness, api, person, root, book } = await open();
    const next = await fakePerson('between@example.invalid');
    const answer = new Subject<unknown>();
    jest.spyOn(api, 'addAddress').mockReturnValueOnce(answer);
    submitIn(await fill(harness, book));
    await rounds(harness);
    const router = TestBed.inject(Router);
    const away = router.navigateByUrl('/customers/' + next.id);
    await rounds(harness);
    button(root, 'Discard changes').click();
    await away;
    await quiet(harness);
    await router.navigateByUrl('/customers/' + person.id);
    await quiet(harness);
    const again = find(root, 'bx-person-addresses');
    expect(button(again, 'Add address').disabled).toBe(false);
    const dialog = await fill(harness, again);
    answer.next({ id: 'x', version: 2 });
    answer.complete();
    await quiet(harness);
    expect(find<HTMLDialogElement>(dialog, 'dialog').open).toBe(true);
    expect([...dialog.querySelectorAll('input')].map(input => input.value)).toContain(
      'Work Road 2',
    );
    expect(lastToast()).toMatchObject({ message: 'Address added.' });
  });

  it('lets the browser ask before the tab closes over a typed address', async () => {
    const { harness, book } = await open();
    const unload = (): boolean => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(unload()).toBe(false);
    await fill(harness, book);
    expect(unload()).toBe(true);
  });

  it('says that a load failed', async () => {
    const { book } = await open(api => {
      jest.spyOn(api, 'addresses').mockReturnValue(throwError(() => new ApiError(503)));
    });
    expect(book.textContent).toContain('The addresses could not be loaded.');
    expect(book.querySelector('.add')).toBeNull();
  });

  it('sends again when another field cures what the server refused', async () => {
    const { harness, api, book } = await open();
    const dialog = await fill(harness, book);
    const add = jest.spyOn(api, 'addAddress').mockReturnValueOnce(
      throwError(
        () =>
          new ApiError(422, {
            code: 'validation',
            violations: [{ field: 'postalCode', code: 'invalid' }],
          }),
      ),
    );
    submitIn(dialog);
    await quiet(harness);
    expect(dialog.textContent).toContain('not valid for this country');
    const country = find<HTMLSelectElement>(dialog, 'select');
    country.value = 'AT';
    country.dispatchEvent(new Event('input'));
    country.dispatchEvent(new Event('change'));
    await quiet(harness);
    expect(dialog.textContent).not.toContain('not valid for this country');
    submitIn(dialog);
    await quiet(harness);
    expect(add).toHaveBeenCalledTimes(2);
  });

  it('writes one thing at a time: the customer form and the book lock each other', async () => {
    const { harness, api, root, book } = await open();
    const saving = new Subject<never>();
    const edit = jest.spyOn(api, 'edit').mockReturnValue(saving);
    const save = (): boolean =>
      find(root, 'form.form').dispatchEvent(new Event('submit', { cancelable: true }));
    type(root, 'form input[name$="lastName"]', 'Name111');
    await quiet(harness);
    save();
    await rounds(harness);
    expect(button(book, 'Add address').disabled).toBe(true);
    saving.error(new ApiError(503));
    await quiet(harness);
    expect(button(book, 'Add address').disabled).toBe(false);

    jest.spyOn(api, 'addAddress').mockReturnValue(new Subject<unknown>());
    submitIn(await fill(harness, book));
    await rounds(harness);
    save();
    await rounds(harness);
    expect(edit).toHaveBeenCalledTimes(1);
    expect(button(find(root, '.actions'), 'Move to trash').disabled).toBe(true);
  });

  it('keeps what is typed when the answer of a share carries the change of a colleague', async () => {
    const { harness, api, person, root, book } = await open(async (api, id) => {
      await firstValueFrom(api.addAddress({ id, version: 1 }, HOME));
    });
    type(root, 'form input[name$="lastName"]', 'Name111');
    await quiet(harness);
    button(
      find(harness.fixture.nativeElement as HTMLElement, '.actions'),
      'Share with customer',
    ).click();
    await quiet(harness);
    const share = api.share.bind(api);
    jest.spyOn(api, 'share').mockImplementation((revision, what) => {
      // The route shares, a colleague saves, then the route reads the customer for its answer.
      share(revision, what).subscribe();
      return api.edit({ id: person.id, version: 3 }, { mainPerson: { lastName: 'Byron' } });
    });
    button(find(book, 'bx-dialog:last-of-type'), 'Share with customer').click();
    await quiet(harness);
    expect(find<HTMLInputElement>(root, 'form input[name$="lastName"]').value).toBe('Name111');
    expect(root.textContent).toContain('changed elsewhere');
  });

  it('keeps the newer book when an older answer comes after it', async () => {
    const late = new Subject<PersonAddressBook>();
    let older: PersonAddressBook | undefined;
    const { harness, root, book } = await open(async (api, id) => {
      await firstValueFrom(api.addAddress({ id, version: 1 }, HOME));
      older = await firstValueFrom(api.addresses(id));
      jest.spyOn(api, 'addresses').mockReturnValueOnce(late);
    });
    type(root, 'form input[name$="lastName"]', 'Name111');
    await quiet(harness);
    find(root, 'form.form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    if (!older) throw new Error('no book');
    late.next(older);
    late.complete();
    await quiet(harness);
    expect(book.textContent).not.toContain('changed elsewhere');
    expect(button(book, 'Add address').disabled).toBe(false);
  });

  it('offers no more for sharing than one share may name', async () => {
    const { harness, api, book } = await open(async (api, id) => {
      await firstValueFrom(api.addAddress({ id, version: 1 }, HOME));
      await firstValueFrom(api.addAddress({ id, version: 2 }, { ...HOME, street: 'Work Road 2' }));
      const read = await firstValueFrom(api.addresses(id));
      jest.spyOn(api, 'addresses').mockReturnValue(of({ ...read, shareMax: 1 }));
    });
    const share = jest.spyOn(api, 'share');
    button(
      find(harness.fixture.nativeElement as HTMLElement, '.actions'),
      'Share with customer',
    ).click();
    await quiet(harness);
    button(find(book, 'bx-dialog:last-of-type'), 'Share with customer').click();
    await quiet(harness);
    expect(share.mock.calls[0]?.[1].addressIds).toHaveLength(1);
  });

  it('saves an address stored without a postal code without asking for one', async () => {
    const { harness, api, book } = await open(async (api, id) => {
      await firstValueFrom(api.addAddress({ id, version: 1 }, { ...HOME, postalCode: '' }));
    });
    const change = jest.spyOn(api, 'changeAddress');
    button(book, 'Edit').click();
    await quiet(harness);
    submitIn(find(book, 'bx-dialog'));
    await quiet(harness);
    expect(change).toHaveBeenCalledTimes(1);
  });

  it('hides the book again after a corrected e-mail address and offers to share it', async () => {
    const { harness, root, book } = await open(async (api, id) => {
      await firstValueFrom(api.addAddress({ id, version: 1 }, HOME));
      const [item] = (await firstValueFrom(api.addresses(id))).items;
      await firstValueFrom(
        api.share(
          { id, version: 2 },
          {
            personIds: [(await firstValueFrom(api.one(id))).mainPerson?.id ?? ''],
            company: false,
            addressIds: [item?.id ?? ''],
            contactIds: [],
          },
        ),
      );
    });
    expect(book.textContent).not.toContain('Not shared');
    const offered = (node: ParentNode): number =>
      [...node.querySelectorAll('button')].filter(
        item => !item.closest('bx-dialog') && item.textContent?.trim() === 'Share with customer',
      ).length;
    expect(offered(root)).toBe(0);

    type(root, 'form input[type="email"]', 'corrected@example.invalid');
    await quiet(harness);
    find(root, 'form.form').dispatchEvent(new Event('submit', { cancelable: true }));
    await rounds(harness);
    const page = harness.fixture.nativeElement as HTMLElement;
    expect(find(page, 'bx-person-addresses').textContent).toContain('Not shared');
    expect(offered(page)).toBe(1);
  });
});
