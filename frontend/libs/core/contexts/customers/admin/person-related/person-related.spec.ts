import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type AdminMe } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { PeopleApi } from '@basic/contexts/customers/api';
import { type FakePeopleApi } from '@basic/contexts/customers/api/fake';

import { fakePerson, personTesting, quiet } from '../person-testing';
import { RecordCustomer } from '../record-customer';

@Component({
  imports: [RecordCustomer],
  template: `<dl>
    <div *bxRecordCustomer="'comment'; id: 'known'; let customer">{{ customer.label }}</div>
    <div *bxRecordCustomer="'comment'; id: 'unknown'; let customer">{{ customer.label }}</div>
  </dl>`,
})
class Facts {}

const fakeApi = (): FakePeopleApi => TestBed.inject(PeopleApi) as FakePeopleApi;

describe('records with the address of a customer', () => {
  it.each(['jane@example.invalid', 'a@' + ('b'.repeat(63) + '.').repeat(3) + 'abc.org'])(
    'links each count by ID for %s',
    async email => {
      const harness = await personTesting();
      const person = await fakePerson(email);
      fakeApi().records.set(person.id, [
        {
          address: email,
          member: 'member-one',
          items: [
            { kind: 'subscriber', count: 1, view: 'confirmed' },
            { kind: 'enquiry', count: 2, view: 'done' },
            { kind: 'comment', count: 100, view: 'all' },
          ],
        },
      ]);
      await harness.navigateByUrl('/customers/' + person.id);
      await quiet(harness);

      const root = harness.fixture.nativeElement as HTMLElement;
      const links = [...root.querySelectorAll<HTMLAnchorElement>('bx-person-related a')];
      expect(links.map(link => link.textContent?.trim())).toEqual([
        'Newsletter subscription: Confirmed',
        'Contact requests (2)',
        'Comments (99+)',
      ]);
      const search = 'customer=' + person.id + '&member=member-one';
      expect(links.map(link => decodeURIComponent(link.getAttribute('href') ?? ''))).toEqual([
        `/newsletter/subscribers?${search}`,
        `/contact/requests?${search}&status=done`,
        `/comments?${search}&view=all`,
      ]);
    },
  );

  it('shows no section, not even a heading, where there is nothing', async () => {
    const harness = await personTesting();
    const person = await fakePerson('nobody@example.invalid');
    await harness.navigateByUrl('/customers/' + person.id);
    await quiet(harness);

    const section = (harness.fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      'bx-person-related',
    );
    expect(section?.textContent?.trim()).toBe('');
    expect(section?.style.display).toBe('none');
  });

  /** The account as the server would answer it now, adopted while the page stays open and the session stays. */
  const adopt = async (change: (me: AdminMe) => Partial<AdminMe>): Promise<void> => {
    const session = TestBed.inject(AdminSession);
    const me = session.me();
    if (!me) throw new Error('nobody is signed in');
    await session.update({ ...me, ...change(me) });
  };
  const without = (list: readonly string[], name: string): string[] =>
    list.filter(entry => entry !== name);

  it.each([
    ['the right goes', 'permissions', 'newsletter.subscribers.read'],
    ['the module goes', 'modules', 'newsletter'],
  ] as const)(
    'takes a line away when %s and asks again when it comes back',
    async (_, list, name) => {
      const harness = await personTesting();
      const person = await fakePerson('jane@example.invalid');
      fakeApi().records.set(person.id, [
        {
          address: 'jane@example.invalid',
          member: 'member-one',
          items: [
            { kind: 'subscriber', count: 1, view: 'confirmed' },
            { kind: 'enquiry', count: 2, view: 'done' },
          ],
        },
      ]);
      const asked = jest.spyOn(fakeApi(), 'related');
      await harness.navigateByUrl('/customers/' + person.id);
      await quiet(harness);
      const lines = (): string[] =>
        [
          ...(harness.fixture.nativeElement as HTMLElement).querySelectorAll('bx-person-related a'),
        ].map(link => link.textContent?.trim() ?? '');
      const both = ['Newsletter subscription: Confirmed', 'Contact requests (2)'];
      expect(lines()).toEqual(both);
      const before = TestBed.inject(AdminSession).generation();

      // The fake still answers both areas: the line has to go for what the viewer has now.
      await adopt(me => ({ [list]: without(me[list] ?? [], name) }));
      await quiet(harness);
      expect(lines()).toEqual(['Contact requests (2)']);
      expect(asked).toHaveBeenCalledTimes(2);

      await adopt(me => ({ [list]: [...(me[list] ?? []), name] }));
      await quiet(harness);
      expect(lines()).toEqual(both);
      expect(asked).toHaveBeenCalledTimes(3);
      expect(TestBed.inject(AdminSession).generation()).toBe(before);
    },
  );

  it.each([
    ['the right of the area goes', 'permissions', 'comments.read'],
    ['the module of the area goes', 'modules', 'comments'],
    ['the right to read customers goes', 'permissions', 'customers.read'],
    ['the module Customers goes', 'modules', 'customers'],
  ] as const)('takes the customer of a record away when %s', async (_, list, name) => {
    await personTesting();
    fakeApi().recordCustomers.set('comment/known', { id: 'c1', label: 'Jane Example' });
    const fixture = TestBed.createComponent(Facts);
    fixture.autoDetectChanges();
    const shown = async (): Promise<string> => {
      await fixture.whenStable();
      await fixture.whenStable();
      return (fixture.nativeElement as HTMLElement).textContent?.trim() ?? '';
    };
    expect(await shown()).toBe('Jane Example');

    await adopt(me => ({ [list]: without(me[list] ?? [], name) }));
    expect(await shown()).toBe('');

    await adopt(me => ({ [list]: [...(me[list] ?? []), name] }));
    expect(await shown()).toBe('Jane Example');
  });

  it('renders the fact only for a record that has a customer', async () => {
    await personTesting();
    fakeApi().recordCustomers.set('comment/known', { id: 'c1', label: 'Jane Example' });
    const fixture = TestBed.createComponent(Facts);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    await fixture.whenStable();

    const frames = (fixture.nativeElement as HTMLElement).querySelectorAll('div');
    expect([...frames].map(frame => frame.textContent?.trim())).toEqual(['Jane Example']);
  });
});
