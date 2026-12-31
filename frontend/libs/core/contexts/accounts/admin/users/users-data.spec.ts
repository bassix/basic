import { type StaffAccount } from '@basic/api';

import { accountName } from './users-data';

describe('accountName', () => {
  const fixture: StaffAccount = {
    id: 'display-account',
    email: 'member@example.test',
    displayName: null,
    status: 'active',
    profiles: [],
    locale: 'en',
    createdAt: '2026-12-01T10:00:00Z',
    lastLoginAt: null,
    invitation: null,
  };

  it.each([
    [null, 'member@example.test'],
    ['', 'member@example.test'],
    ['   ', 'member@example.test'],
    ['  Ada Lovelace  ', 'Ada Lovelace'],
    ['  Łukasz Żółć  ', 'Łukasz Żółć'],
    ['Mary  Ann', 'Mary  Ann'],
  ])('shows %s as %s', (displayName, expected) => {
    const account: StaffAccount = { ...fixture, displayName };
    const before: StaffAccount = { ...account, profiles: [...account.profiles] };

    expect(accountName(account)).toBe(expected);
    expect(account).toEqual(before);
  });
});
