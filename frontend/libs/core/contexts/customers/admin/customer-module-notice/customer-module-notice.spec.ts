import { TestBed } from '@angular/core/testing';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';

import { find, frame } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { customerTesting } from '../customer-testing';

it('explains retained access while off and offers Modules only to staff who can read it', async () => {
  const harness = await customerTesting();
  const root = harness.fixture.nativeElement as HTMLElement;
  const notice = find(root, 'bx-customer-module-notice');
  expect(notice.textContent).toBe('');
  const session = TestBed.inject(AdminSession);
  const account = session.me();
  if (!account) throw new Error('Missing fixture staff session');
  await session.update({
    ...account,
    modules: [],
    permissions: ['admin.access', 'customers.read', 'customers.delete'],
  });
  await settle(harness.fixture);
  await frame();
  await settle(harness.fixture);
  expect(notice.textContent).toContain('The module Customers is switched off.');
  expect(notice.textContent).toContain('Reading, export and erasure remain available.');
  expect(notice.querySelector('a')).toBeNull();
  await session.update({ ...account, modules: [] });
  await settle(harness.fixture);
  expect(notice.querySelector('a')?.getAttribute('href')).toBe('/modules#m-customers');
  expect(notice.querySelector('a')?.textContent?.trim()).toBe('Manage activation in Modules');
});
