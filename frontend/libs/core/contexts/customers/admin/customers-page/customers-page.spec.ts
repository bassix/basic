import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ApiError } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { CustomersApi, PeopleApi } from '@basic/contexts/customers/api';
import { firstValueFrom, Subject, throwError } from 'rxjs';

import { find, frame, plainText, settleAlerts } from '../../../../testing/dom';
import { customersModule } from '../../descriptor';
import { button, emailOf, fakePerson, personTesting, quiet, rounds, type } from '../person-testing';

/** The first name of the form of either model; the form of the person model starts with the kind and the address. */
const FIRST_NAME = {
  person: 'input[name$="firstName"]',
  account: 'bx-form-field:nth-of-type(2) input',
} as const;

describe('Customers on an installation of either model', () => {
  it('shows the accounts of today and asks the person list for nothing but the model', async () => {
    const harness = await personTesting('/customers', 'account');
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.querySelector('bx-customer-list')).not.toBeNull();
    expect(root.querySelector('bx-person-list')).toBeNull();
    expect(root.textContent).toContain('Invite customer');
    const page = jest.spyOn(TestBed.inject(PeopleApi), 'page');
    await harness.navigateByUrl('/customers?view=pending');
    await quiet(harness);
    expect(page).not.toHaveBeenCalled();
  });

  it('reports a model that cannot be read and asks again, without guessing a screen', async () => {
    let model: jest.SpyInstance | undefined;
    const harness = await personTesting('/customers', 'person', () => {
      model = jest
        .spyOn(TestBed.inject(PeopleApi), 'model')
        .mockReturnValue(throwError(() => new ApiError(503)));
    });
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.querySelector('bx-person-list')).toBeNull();
    expect(root.querySelector('bx-customer-list')).toBeNull();
    expect(root.textContent).not.toContain('Invite customer');

    model?.mockRestore();
    button(find(root, 'bx-error-state'), 'Try again').click();
    await quiet(harness);
    expect(root.querySelector('bx-error-state')).toBeNull();
    expect(root.querySelector('bx-person-list')).not.toBeNull();
  });

  it('asks for the model once per session, also when the account object is replaced', async () => {
    let model: jest.SpyInstance | undefined;
    const harness = await personTesting('/customers', 'person', () => {
      model = jest.spyOn(TestBed.inject(PeopleApi), 'model');
    });
    const root = harness.fixture.nativeElement as HTMLElement;
    const list = find(root, 'bx-person-list');
    const session = TestBed.inject(AdminSession);
    const me = session.me();
    if (!me) throw new Error('Missing fixture staff session');
    // What a change of the admin language does: the same account and rights in a new object.
    await session.update({ ...me });
    await quiet(harness);
    expect(model).toHaveBeenCalledTimes(1);
    expect(root.querySelector('bx-person-list')).toBe(list);
  });

  it('lets staff add a customer without account and lists them by account', async () => {
    const harness = await personTesting();
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.querySelector('bx-customer-list')).toBeNull();
    expect(root.textContent).toContain('No customers yet');
    expect(root.textContent).toContain('Add a private customer or a company.');
    // Nothing of the account model is offered: the invitation is the one of this model, with first and last name.
    expect(root.querySelector('bx-customer-invite')).toBeNull();
    button(find(root, '.page-actions'), 'Invite customer').click();
    await quiet(harness);
    expect(find(root, 'dialog[open]').textContent).toContain('Last name (optional)');
    button(find(root, 'dialog[open]'), 'Cancel').click();
    await quiet(harness);

    button(find(root, '.page-actions'), 'Add customer').click();
    await quiet(harness);
    const dialog = find(root, 'bx-person-create dialog[open]');
    type(dialog, 'input[type="email"]', 'Guest-Canary@Example.invalid');
    type(dialog, 'input[name$="firstName"]', 'Ada');
    type(dialog, 'input[name$="lastName"]', 'Canary');
    find(dialog, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);

    expect(root.querySelector('bx-person-create dialog[open]')).toBeNull();
    expect(TestBed.inject(ToastService).toasts().at(-1)).toMatchObject({
      message: 'Customer 10001 added.',
      kind: 'success',
    });
    expect(find(root, 'bx-person-detail').textContent).toContain('Ada Canary');
    expect(root.textContent).toContain('10001');
    await harness.navigateByUrl('/customers');
    await quiet(harness);
    const identity = find(root, 'table .customer-identity');
    expect(identity.querySelector('a')?.textContent).toBe('Ada Canary');
    // The list was empty, so the button that opened the dialog may be gone: the focus is on the new entry.
    await frame();
    await quiet(harness);
    expect(document.activeElement).toBe(identity.querySelector('a'));
    expect(identity.closest('tr')?.querySelector('td[data-wide]')?.textContent?.trim()).toBe(
      'guest-canary@example.invalid',
    );
    expect(root.textContent).toContain('All (1)');
    expect(root.textContent).toContain('Without account (1)');
    expect(root.textContent).toContain('With account (0)');
    expect(root.textContent).toContain('Trash (0)');
    expect(find(root, 'table bx-badge').textContent?.trim()).toBe('No account');
    const actions = [...root.querySelectorAll('[role="menuitem"]')].map(item =>
      item.textContent?.trim(),
    );
    expect([...new Set(actions)]).toEqual(['Invite to an account', 'Move to trash']);
    expect(TestBed.inject(Router).url).not.toContain('canary');
  });

  it('separates customers with and without account and keeps the trash apart', async () => {
    const harness = await personTesting();
    await fakePerson('guest@example.invalid');
    const member = await fakePerson('member@example.invalid', { account: 'active' });
    await harness.navigateByUrl('/customers?view=account');
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('With account (1)');
    expect(root.textContent).toContain(emailOf(member));
    expect(root.textContent).not.toContain('guest@example.invalid');
    expect(find(root, 'table bx-badge').textContent?.trim()).toBe('Active');
    await harness.navigateByUrl('/customers?view=trash');
    await quiet(harness);
    expect(root.textContent).toContain('The trash is empty');
  });
});

it('guards the list route, so the open forms are asked about', () => {
  const list = customersModule.pages?.find(page => page.path === 'customers');
  expect(list?.confirmLeave).toBe(true);
});

describe.each([
  ['person', 'Add customer', 'bx-person-create'],
  ['account', 'Invite customer', 'bx-customer-invite'],
] as const)('leaving the open form of the %s model', (model, label, tag) => {
  it('says only how long to wait while the open form is limited', async () => {
    const harness = await personTesting('/customers', model);
    const root = harness.fixture.nativeElement as HTMLElement;
    const limited = throwError(() => new ApiError(429, { retryAfter: 125 }));
    if (model === 'person')
      jest.spyOn(TestBed.inject(PeopleApi), 'create').mockReturnValue(limited);
    else jest.spyOn(TestBed.inject(CustomersApi), 'invite').mockReturnValue(limited);
    button(root, label).click();
    await quiet(harness);
    const dialog = find(root, tag + ' dialog[open]');
    type(dialog, 'input[type="email"]', 'limit-canary@example.invalid');
    find(dialog, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    await settleAlerts(harness.fixture);
    expect(Array.from(dialog.querySelectorAll('bx-alert .text'), plainText)).toEqual([
      'Please try again in 2 minutes, 5 seconds.',
    ]);
    // The next try stops at the empty address: only the field speaks then.
    type(dialog, 'input[type="email"]', '');
    find(dialog, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    expect(dialog.querySelector('bx-alert')).toBeNull();
    const requiredField = model === 'person' ? 'input[name$="lastName"]' : 'input[type="email"]';
    expect(dialog.querySelector(requiredField)?.getAttribute('aria-invalid')).toBe('true');
  });

  it.each([
    [500, 'The change could not be saved. Please try again.'],
    [502, 'Result unknown. Check this item before trying again.'],
  ])(
    'asks first, also while the request runs, and says the result of a %s wherever the person is',
    async (status, message) => {
      const harness = await personTesting('/customers', model);
      const root = harness.fixture.nativeElement as HTMLElement;
      const router = TestBed.inject(Router);
      const answer = new Subject<never>();
      if (model === 'person')
        jest.spyOn(TestBed.inject(PeopleApi), 'create').mockReturnValue(answer);
      else jest.spyOn(TestBed.inject(CustomersApi), 'invite').mockReturnValue(answer);
      button(root, label).click();
      await quiet(harness);
      const dialog = find(root, tag + ' dialog[open]');
      type(dialog, 'input[type="email"]', 'leave-canary@example.invalid');
      find(dialog, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
      await rounds(harness);

      const stay = harness.navigateByUrl('/customers/elsewhere');
      await rounds(harness);
      button(root, 'Keep editing').click();
      await stay;
      await rounds(harness);
      expect(router.url).toBe('/customers');
      expect(find<HTMLInputElement>(dialog, 'input[type="email"]').value).toBe(
        'leave-canary@example.invalid',
      );

      const leave = harness.navigateByUrl('/customers/elsewhere');
      await rounds(harness);
      button(root, 'Discard changes').click();
      await leave;
      await quiet(harness);
      expect(router.url).toBe('/customers/elsewhere');
      answer.error(new ApiError(status));
      await quiet(harness);
      expect(TestBed.inject(ToastService).toasts().at(-1)).toMatchObject({
        message,
        kind: 'error',
      });
    },
  );

  it('asks before the link to the existing customer replaces the form, and keeps it for a new tab', async () => {
    const harness = await personTesting('/customers', model);
    const root = harness.fixture.nativeElement as HTMLElement;
    const router = TestBed.inject(Router);
    const { id, email } =
      model === 'person'
        ? await fakePerson('taken-canary@example.invalid').then(customer => ({
            id: customer.id,
            email: emailOf(customer),
          }))
        : await firstValueFrom(
            TestBed.inject(CustomersApi).invite({ email: 'taken-canary@example.invalid' }),
          );
    button(root, label).click();
    await quiet(harness);
    const dialog = find(root, tag + ' dialog[open]');
    type(dialog, 'input[type="email"]', email);
    type(dialog, FIRST_NAME[model], 'Ada');
    find(dialog, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    const link = find<HTMLAnchorElement>(dialog, 'bx-alert a');
    const kept = (): void => {
      expect(router.url).toBe('/customers');
      expect(dialog.hasAttribute('open')).toBe(true);
      expect(find<HTMLInputElement>(dialog, 'input[type="email"]').value).toBe(email);
      expect(find<HTMLInputElement>(dialog, FIRST_NAME[model]).value).toBe('Ada');
    };

    link.click();
    await rounds(harness);
    button(root, 'Keep editing').click();
    await rounds(harness);
    kept();

    // The browser opens the other tab; jsdom has none.
    root.addEventListener('click', event => event.preventDefault(), { once: true });
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    await rounds(harness);
    expect(root.querySelectorAll('dialog[open]')).toHaveLength(1);
    kept();

    link.click();
    await rounds(harness);
    button(root, 'Discard changes').click();
    await rounds(harness);
    await quiet(harness);
    expect(router.url).toBe('/customers/' + id);
    if (model === 'person')
      expect(find<HTMLInputElement>(root, 'form input[type="email"]').value).toBe(email);
    else expect(find(root, '.facts').textContent).toContain(email);
  });

  it('forgets what was said about an address once it is corrected, and the link with it', async () => {
    const harness = await personTesting('/customers', model);
    const root = harness.fixture.nativeElement as HTMLElement;
    const email = 'wrong-canary@example.invalid';
    if (model === 'person') await fakePerson(email);
    else await firstValueFrom(TestBed.inject(CustomersApi).invite({ email }));
    button(root, label).click();
    await quiet(harness);
    const dialog = find(root, tag + ' dialog[open]');
    type(dialog, 'input[type="email"]', email);
    find(dialog, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    expect(find(dialog, 'bx-alert').textContent).toContain('This address already');
    type(dialog, FIRST_NAME[model], 'Ada');
    await quiet(harness);
    expect(dialog.querySelector('bx-alert a')).not.toBeNull();

    type(dialog, 'input[type="email"]', 'right-canary@example.invalid');
    await quiet(harness);
    expect(dialog.querySelector('bx-alert')).toBeNull();
    expect(dialog.querySelector('a[href*="/customers/"]')).toBeNull();
  });

  it('says why an address was refused after the form is gone, in the words of the form', async () => {
    const harness = await personTesting('/customers', model);
    const root = harness.fixture.nativeElement as HTMLElement;
    const answer = new Subject<never>();
    if (model === 'person') jest.spyOn(TestBed.inject(PeopleApi), 'create').mockReturnValue(answer);
    else jest.spyOn(TestBed.inject(CustomersApi), 'invite').mockReturnValue(answer);
    button(root, label).click();
    await quiet(harness);
    type(find(root, tag), 'input[type="email"]', 'trash-canary@example.invalid');
    find(root, tag + ' form').dispatchEvent(new Event('submit', { cancelable: true }));
    await rounds(harness);
    const leave = harness.navigateByUrl('/customers/elsewhere');
    await rounds(harness);
    button(root, 'Discard changes').click();
    await leave;
    await quiet(harness);
    answer.error(
      new ApiError(409, {
        code: model === 'person' ? 'customer_exists' : 'account_exists',
        violations: [{ field: 'email', code: 'trash' }],
      }),
    );
    await quiet(harness);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toContain('is in the trash');
  });

  it('lets the browser ask before the tab closes over the open form', async () => {
    const harness = await personTesting('/customers', model);
    const root = harness.fixture.nativeElement as HTMLElement;
    const closing = (): boolean =>
      !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    button(root, label).click();
    await quiet(harness);
    expect(closing()).toBe(false);
    type(find(root, tag), 'input[type="email"]', 'tab-canary@example.invalid');
    await quiet(harness);
    expect(closing()).toBe(true);
    button(find(root, tag), 'Cancel').click();
    await quiet(harness);
    expect(closing()).toBe(true);
    button(root, 'Discard changes').click();
    await quiet(harness);
    expect(closing()).toBe(false);
  });
});
