import { TestBed } from '@angular/core/testing';
import { ToastService } from '@basic/components';
import { PeopleApi } from '@basic/contexts/customers/api';
import { firstValueFrom, of } from 'rxjs';

import { find } from '../../../../testing/dom';
import { button, fakePerson, personTesting, quiet, type } from '../person-testing';

const lastToast = (): string | undefined => TestBed.inject(ToastService).toasts().at(-1)?.message;

/** The focus comes back in a later task, on a busy machine after more than one. */
async function focusOn(section: HTMLElement, selector: string): Promise<void> {
  for (let wait = 0; wait < 200 && document.activeElement !== find(section, selector); wait += 1)
    await new Promise(resolve => setTimeout(resolve, 10));
  expect(document.activeElement).toBe(find(section, selector));
}

describe('contact details of a customer', () => {
  it('adds, changes and removes a detail, with the sharing button at the top while one is hidden', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const customer = await fakePerson('contacts@example.invalid', { firstName: 'Ada' });
    await harness.navigateByUrl('/customers/' + customer.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const section = find(root, 'bx-person-contacts');
    expect(section.textContent).toContain('No contact details yet');

    button(section, 'Add contact detail').click();
    await quiet(harness);
    expect(document.activeElement).toBe(find(section, 'dialog[open] form select'));
    for (const invalid of ['030x98234', '030#98234', '/.']) {
      type(section, 'input[type="tel"]', invalid);
      find(section, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
      await quiet(harness);
      expect(find(section, 'input[type="tel"]').getAttribute('aria-invalid')).toBe('true');
    }
    type(section, 'input[type="tel"]', '+49/2133.100');
    find(section, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    expect(lastToast()).toBe('Contact detail added.');
    expect(find(section, 'bx-table tbody').textContent).toContain('+49 2133 100');
    expect((await firstValueFrom(api.contacts(customer.id))).items).toMatchObject([
      { personId: customer.mainPerson?.id, kind: 'phone', value: '+49 2133 100', label: null },
    ]);
    expect(button(find(root, '.actions'), 'Share with customer').disabled).toBe(false);

    find(section, 'bx-table tbody bx-menu-button button').click();
    await quiet(harness);
    button(find(section, 'bx-table tbody'), 'Edit').click();
    await quiet(harness);
    type(section, 'input[type="tel"]', '+49 2133 200');
    find(section, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    expect(find(section, 'bx-table tbody').textContent).toContain('+49 2133 200');
    await focusOn(section, 'bx-table tbody bx-menu-button button');

    find(section, 'bx-table tbody bx-menu-button button').click();
    await quiet(harness);
    button(find(section, 'bx-table tbody'), 'Remove').click();
    await quiet(harness);
    button(find(section, 'dialog[open]'), 'Remove').click();
    await quiet(harness);
    expect((await firstValueFrom(api.contacts(customer.id))).items).toEqual([]);
    expect(section.textContent).toContain('No contact details yet');
  });

  it('distinguishes namesakes and saves the selected person id', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const company = await fakePerson('jonas@example.invalid', {
      companyName: 'Acme GmbH',
      lastName: 'Smith',
    });
    const second = await firstValueFrom(
      api.addPerson(company, { lastName: 'Smith', function: 'Sales' }),
    );
    await firstValueFrom(
      api.addPerson(
        { id: company.id, version: second.version },
        { lastName: 'Smith', function: 'Sales' },
      ),
    );
    await harness.navigateByUrl('/customers/' + company.id);
    await quiet(harness);
    const section = find(
      harness.fixture.nativeElement as HTMLElement,
      'bx-person-detail > bx-person-contacts',
    );
    button(section, 'Add contact detail').click();
    await quiet(harness);
    const select = find<HTMLSelectElement>(section, 'select[name$="owner"]');
    const names = [...select.options]
      .map(option => option.text.trim())
      .filter(name => name.includes('Smith'));
    expect(new Set(names).size).toBe(3);
    expect(names.join(' ')).toContain('jonas@example.invalid');
    expect(names.join(' ')).toContain('Sales');
    select.value = second.id;
    select.dispatchEvent(new Event('change'));
    type(section, 'input[type="tel"]', '+49 2133 300');
    find(section, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    expect((await firstValueFrom(api.contacts(company.id))).items).toMatchObject([
      { personId: second.id },
    ]);
  });

  it('explains a full shared limit even when the company has no details', async () => {
    const harness = await personTesting();
    const company = await fakePerson('jonas@example.invalid', { companyName: 'Acme GmbH' });
    jest
      .spyOn(TestBed.inject(PeopleApi), 'contacts')
      .mockReturnValue(of({ items: [], total: 100, max: 100, version: company.version }));
    await harness.navigateByUrl('/customers/' + company.id);
    await quiet(harness);
    const section = find(
      harness.fixture.nativeElement as HTMLElement,
      'bx-person-detail > bx-person-contacts',
    );
    expect(button(section, 'Add contact detail').disabled).toBe(true);
    expect(section.textContent).toContain('at most 100 contact details');
  });

  it('asks a company with a contact person whose a new detail is', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const company = await fakePerson('jonas@example.invalid', { companyName: 'Acme GmbH' });
    await harness.navigateByUrl('/customers/' + company.id);
    await quiet(harness);
    const section = find(harness.fixture.nativeElement as HTMLElement, 'bx-person-contacts');
    button(section, 'Add contact detail').click();
    await quiet(harness);
    expect(find(section, 'dialog[open]').textContent).toContain('Contact for');
    type(section, 'input[type="tel"]', '+49 2133 300');
    find(section, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await quiet(harness);
    expect((await firstValueFrom(api.contacts(company.id))).items).toMatchObject([
      { personId: null },
    ]);
    expect(find(section, 'bx-table thead').textContent).toContain('Contact for');

    const root = harness.fixture.nativeElement as HTMLElement;
    button(find(root, '.actions'), 'Share with customer').click();
    await quiet(harness);
    button(find(root, 'bx-person-addresses dialog[open]'), 'Share with customer').click();
    await quiet(harness);
    await focusOn(section, 'bx-table tbody bx-menu-button button');
  });

  it('shows each shared detail whole: kind, value, label and whose it is', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const company = await fakePerson('lines@example.invalid', {
      companyName: 'Acme GmbH',
      firstName: 'Ada',
      lastName: 'Lovelace',
    });
    const number = '+49 2133 400';
    await firstValueFrom(
      api.addContact(company, null, { kind: 'phone', value: number, label: 'Reception' }),
    );
    await firstValueFrom(
      api.addContact({ ...company, version: 2 }, company.mainPerson?.id ?? null, {
        kind: 'phone',
        value: number,
        label: 'Home',
      }),
    );
    await harness.navigateByUrl('/customers/' + company.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const own = `Phone of Ada Lovelace: ${number} (Home)`;
    const companys = `Phone of the company: ${number} (Reception)`;

    button(find(root, '.actions'), 'Share with customer').click();
    await quiet(harness);
    const share = find(root, 'bx-person-addresses dialog[open]');
    expect(share.textContent).toContain(companys);
    expect(share.textContent).toContain(own);
    button(share, 'Cancel').click();
    await quiet(harness);

    button(root, 'Invite to an account').click();
    await quiet(harness);
    const invitation = find(root, 'bx-person-invite dialog[open]');
    expect(invitation.textContent).toContain(own);
    // The invitation shares what belongs to the person, not what is the company's.
    expect(invitation.textContent).not.toContain(companys);
  });
});
