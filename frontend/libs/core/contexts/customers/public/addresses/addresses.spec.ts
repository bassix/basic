import { TestBed } from '@angular/core/testing';
import { ApiError } from '@basic/api';
import { AddressApi } from '@basic/contexts/customers/api';
import { of, throwError } from 'rxjs';

import { find } from '../../../../testing/dom';
import { CUSTOMER, configureAccount, enter, openAccount } from '../account-testing';
import { countries, issue } from '../postal';

afterEach(() => document.body.replaceChildren());
describe('Addresses', () => {
  it('starts clean and protects an invalid or conflicting draft', async () => {
    configureAccount();
    const save = jest.fn(() => throwError(() => new ApiError(409)));
    TestBed.overrideProvider(AddressApi, {
      useValue: { list: () => of({ items: [], version: '', total: 0, page: 1, pages: 1 }), save },
    });
    const { root, quiet, submit } = await openAccount('/en/account/addresses');
    find(root, '.add button').click();
    await quiet();
    expect(find<HTMLSelectElement>(root, 'select').value).toBe('GB');
    expect(root.querySelector('bx-profile-save-bar')).toBeNull();
    enter(root, 'input[name=name]', 'Zoë');
    await submit();
    expect(root.textContent).toContain('Enter a street address.');
    expect(save).not.toHaveBeenCalled();
    enter(root, 'input[name=street]', 'Long Street');
    enter(root, 'input[name=postalCode]', '01234');
    enter(root, 'input[name=city]', 'York');
    await submit();
    expect(root.textContent).toContain('Reload addresses');
    expect(find<HTMLInputElement>(root, 'input[name=name]').value).toBe('Zoë');
  });
  it('renders the new default first and asks before removing it', async () => {
    configureAccount();
    const base = {
      company: '',
      street: 'Long Lane',
      line2: '',
      postalCode: '00123',
      city: 'York',
      region: '',
      country: 'GB',
      phone: '',
    };
    const first = { ...base, id: 'a', name: 'A'.repeat(80), isDefault: true };
    const second = { ...base, id: 'b', name: 'Second', isDefault: false };
    const page = {
      items: [first, second],
      total: 7,
      max: 7,
      page: 1,
      pages: 3,
      version: 'v1',
      successor: second,
    };
    const list = jest
      .fn()
      .mockReturnValueOnce(of(page))
      .mockReturnValue(
        of({
          ...page,
          items: [
            { ...second, isDefault: true },
            { ...first, isDefault: false },
          ],
          successor: { ...first, isDefault: false },
          version: 'v2',
        }),
      );
    const makeDefault = jest.fn(() => of({ id: 'b' }));
    const remove = jest.fn();
    TestBed.overrideProvider(AddressApi, { useValue: { list, makeDefault, remove } });
    const { root, quiet } = await openAccount('/en/account/addresses');
    expect(root.textContent).toContain('00123 York');
    expect(find<HTMLButtonElement>(root, '.add button').disabled).toBe(true);
    expect(root.textContent).toContain('You can save up to 7 addresses.');
    find(root, 'button[aria-label="Make default address for Second, Long Lane"]').click();
    await quiet();
    expect(makeDefault).toHaveBeenCalledWith('v1', 'b');
    expect(find(root, 'li [role=heading]').textContent?.trim()).toBe('Second');
    find(root, 'button[aria-label^="Remove address for Second"]').click();
    await quiet();
    expect(find(root, 'dialog[open]').textContent).toContain(first.name);
    find(root, '.safe button').click();
    await quiet();
    expect(remove).not.toHaveBeenCalled();
  });
  it('falls through when Customers is off', async () => {
    configureAccount(CUSTOMER, false);
    const { root } = await openAccount('/en/account/addresses');
    expect(root.querySelector('bx-not-found-page')).not.toBeNull();
  });
  it('uses the full catalogue and validates international text and phone characters', () => {
    expect(countries('de')).toHaveLength(249);
    expect(issue('line2', 'a\u202eb')).toBe('control');
    expect(issue('country', 'ZZ')).toBe('invalidCountry');
    expect(issue('phone', '+49 (30) 123-45')).toBeUndefined();
    expect(issue('phone', '030/98.234')).toBeUndefined();
    expect(issue('phone', '030x98234')).toBe('invalidPhone');
    expect(issue('phone', '030#98234')).toBe('invalidPhone');
    expect(issue('phone', '/.')).toBe('digits');
    expect(issue('phone', '+ ()')).toBe('digits');
    expect(issue('name', '海'.repeat(101))).toBe('tooLong');
  });
});
