import { TestBed } from '@angular/core/testing';
import { ApiError, ModuleState } from '@basic/api';
import { PeopleApi, type PersonFreeText } from '@basic/contexts/customers/api';
import { firstValueFrom, of, throwError } from 'rxjs';

import { find } from '../../../../testing/dom';
import { savedFiles } from '../customer-testing';
import { button, fakePerson, personTesting, quiet } from '../person-testing';

async function company(persons = 2): Promise<{
  root: HTMLElement;
  second: string;
  id: string;
  files: ReturnType<typeof savedFiles>;
  settle: () => Promise<void>;
}> {
  const harness = await personTesting();
  const customer = await fakePerson('jonas@example.invalid', {
    companyName: 'Acme GmbH',
    firstName: 'Jonas',
  });
  const api = TestBed.inject(PeopleApi);
  const added =
    persons > 1
      ? await firstValueFrom(api.addPerson(customer, { firstName: 'Mara', lastName: 'Winter' }))
      : null;
  if (persons === 0)
    await firstValueFrom(api.removePerson(customer, customer.mainPerson?.id ?? ''));
  await harness.navigateByUrl('/customers/' + customer.id);
  await quiet(harness);
  const root = harness.fixture.nativeElement as HTMLElement;
  return {
    root,
    files: savedFiles(root),
    second: added?.id ?? '',
    id: customer.id,
    settle: () => quiet(harness),
  };
}

async function ask(root: HTMLElement, settle: () => Promise<void>): Promise<HTMLElement> {
  find(root, '.contact tbody tr:nth-child(2) bx-menu-button button').click();
  await settle();
  button(find(root, '.contact tbody tr:nth-child(2)'), 'Export data').click();
  await settle();
  return find(root, 'bx-person-export dialog[open]');
}

describe('the export of one contact person', () => {
  afterEach(() => jest.restoreAllMocks());

  it('names what is not in the file, saves the person who asked and says what is missing', async () => {
    const { root, files, second, id, settle } = await company();
    const api = TestBed.inject(PeopleApi);
    const free = (
      place: PersonFreeText['place'],
      value: string,
      shared = false,
    ): PersonFreeText => ({
      place,
      value,
      shared,
      id: place === 'person' ? second : null,
    });
    jest.spyOn(api, 'mentions').mockReturnValue(
      of({
        items: [
          { place: 'address', id: null, field: 'recipient', value: 'Mara Winter', cleared: true },
        ],
        free: [
          free('person', 'For Jonas', true),
          free('company', 'Acme GmbH'),
          free('address', 'Mara Winter, Harbour Street 3'),
          free('registration', 'Nora Winter', true),
          free('booking', 'Window seat'),
        ],
        leftOut: { before: '2026-12-01T10:00:00Z', records: 4 },
        version: 2,
      }),
    );
    const data = { persons: [], leftOut: { before: '2026-12-01T10:00:00Z', records: 3 } };
    const read = jest
      .spyOn(api, 'exportPerson')
      .mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 120 })))
      .mockReturnValueOnce(of(data));
    find(root, '.contact tbody tr:nth-child(2) bx-menu-button button').click();
    await settle();
    button(find(root, '.contact tbody tr:nth-child(2)'), 'Export data').click();
    await settle();
    const dialog = find(root, 'bx-person-export dialog[open]');
    expect(dialog.textContent).toContain('Export the data of Mara Winter');
    expect(
      Array.from(dialog.querySelectorAll('li'), entry =>
        entry.textContent?.replace(/\s+/g, ' ').trim(),
      ),
    ).toEqual([
      'Function: For Jonas (may also contain data of somebody else)',
      'Company name: Acme GmbH',
      'Address: Mara Winter, Harbour Street 3',
      'Name given at a registration: Nora Winter (may also contain data of somebody else)',
      'Other entry: Window seat',
    ]);
    // What staff are asked to copy ends where the file ends, and they are told so before the download.
    expect(find(dialog, 'bx-alert').textContent).toMatch(
      /created before .+2026.+ are not listed .*\(4\)/,
    );

    button(dialog, 'Export data').click();
    await settle();
    expect(dialog.querySelector('bx-rate-limit-notice')).not.toBeNull();
    expect(files).toHaveLength(0);

    button(dialog, 'Export data').click();
    await settle();
    expect(read).toHaveBeenLastCalledWith(id, second, 2);
    expect(files).toEqual([{ name: 'contact-person.json', type: 'application/json' }]);
    expect(find(dialog, 'bx-alert').textContent).toMatch(/Entries created before .+2026.+ \(3\)/);
    button(dialog, 'Close').click();
    await settle();
    expect(root.querySelector('bx-person-export dialog[open]')).toBeNull();
  });

  it('closes after a complete file and works with Customers off, where nothing else is offered', async () => {
    const { root, files, id, settle } = await company();
    const api = TestBed.inject(PeopleApi);
    const mentions = jest.spyOn(api, 'mentions');
    const read = jest.spyOn(api, 'exportPerson');
    TestBed.inject(ModuleState).adopt(['customer_account']);
    await settle();
    expect(root.querySelector('.contact .select')).toBeNull();
    find(root, '.contact tbody bx-menu-button button').click();
    await settle();
    const entries = Array.from(
      root.querySelectorAll('.contact tbody tr:first-child [role=menuitem]'),
    );
    expect(entries.map(entry => entry.textContent?.trim())).toEqual(['Export data']);
    button(find(root, '.contact tbody'), 'Export data').click();
    await settle();
    const dialog = find(root, 'bx-person-export dialog[open]');
    expect(find(dialog, 'bx-alert').textContent).toContain('needs the Customers module');
    expect(dialog.textContent).not.toContain('Try again');
    button(dialog, 'Export data').click();
    await settle();
    expect(files).toHaveLength(1);
    expect(mentions).not.toHaveBeenCalled();
    expect(read.mock.calls.map(([customer, , version]) => [customer, version])).toEqual([[id, 2]]);
    expect(root.querySelector('bx-person-export dialog[open]')).toBeNull();
  });

  it('says that the entries could not be shown, tries again and can do without them', async () => {
    const { root, files, id, second, settle } = await company();
    const api = TestBed.inject(PeopleApi);
    const mentions = jest
      .spyOn(api, 'mentions')
      .mockReturnValue(throwError(() => new ApiError(500)));
    const read = jest.spyOn(api, 'exportPerson');
    const dialog = await ask(root, settle);
    expect(find(dialog, 'bx-alert').textContent).toContain('could not be shown');
    button(dialog, 'Try again').click();
    await settle();
    expect(mentions).toHaveBeenCalledTimes(2);
    button(dialog, 'Export data').click();
    await settle();
    expect(read).toHaveBeenCalledWith(id, second, 2);
    expect(files).toHaveLength(1);
  });

  // Issue 3060: a colleague corrects the name and the address of the person while the question is on its way.
  const corrected = async (id: string, person: string): Promise<void> => {
    const api = TestBed.inject(PeopleApi);
    await firstValueFrom(
      api.editPerson(await firstValueFrom(api.one(id)), person, {
        firstName: 'Nora',
        email: 'nora@example.invalid',
      }),
    );
  };

  it('shows the person anew together with newer entries, before anybody can confirm', async () => {
    const { root, files, id, second, settle } = await company();
    const api = TestBed.inject(PeopleApi);
    const read = jest.spyOn(api, 'exportPerson');
    find(root, '.contact tbody tr:nth-child(2) bx-menu-button button').click();
    await settle();
    await corrected(id, second);
    button(find(root, '.contact tbody tr:nth-child(2)'), 'Export data').click();
    await settle();
    const dialog = find(root, 'bx-person-export dialog[open]');
    expect(find(dialog, 'bx-alert').textContent).toContain('changed in the meantime');
    expect(dialog.textContent).toContain('Export the data of Nora Winter');
    expect(dialog.textContent).toContain('nora@example.invalid');
    expect(dialog.textContent).not.toContain('Mara');
    button(dialog, 'Export data').click();
    await settle();
    expect(read.mock.calls).toEqual([[id, second, 3]]);
    expect(files).toHaveLength(1);
  });

  it.each([true, false])(
    'saves nothing of a person who changed after the question, with the entries shown: %s',
    async listed => {
      const { root, files, id, second, settle } = await company();
      const api = TestBed.inject(PeopleApi);
      if (!listed) TestBed.inject(ModuleState).adopt(['customer_account']);
      const read = jest.spyOn(api, 'exportPerson');
      const dialog = await ask(root, settle);
      expect(dialog.textContent).toContain('Export the data of Mara Winter');
      await corrected(id, second);
      button(dialog, 'Export data').click();
      await settle();
      expect(files).toHaveLength(0);
      expect(find(dialog, 'bx-alert').textContent).toContain('changed in the meantime');
      expect(dialog.textContent).toContain('Export the data of Nora Winter');
      button(dialog, 'Export data').click();
      await settle();
      expect(read.mock.calls).toEqual([
        [id, second, 2],
        [id, second, 3],
      ]);
      expect(files).toHaveLength(1);
    },
  );

  // Issue 3050: what the file holds depends on the kind of the customer, so another kind needs another question.
  const turned = async (id: string): Promise<void> => {
    const api = TestBed.inject(PeopleApi);
    await firstValueFrom(api.edit(await firstValueFrom(api.one(id)), { kind: 'person' }));
  };

  it.each(['before the question', 'behind the question', 'with Customers off'])(
    'asks for the file of a private customer when the company has become one: %s',
    async when => {
      const { root, files, id, settle } = await company(1);
      const api = TestBed.inject(PeopleApi);
      const one = jest.spyOn(api, 'exportPerson');
      const whole = jest.spyOn(api, 'export');
      if (when === 'with Customers off') TestBed.inject(ModuleState).adopt(['customer_account']);
      await settle();
      find(root, '.contact tbody bx-menu-button button').click();
      await settle();
      if (when === 'before the question') await turned(id);
      button(find(root, '.contact tbody'), 'Export data').click();
      await settle();
      if (when !== 'before the question') {
        const dialog = find(root, 'bx-person-export dialog[open]');
        expect(dialog.textContent).toContain('text that staff or somebody else typed');
        await turned(id);
        button(dialog, 'Export data').click();
        await settle();
      }
      expect(root.querySelector('bx-person-export dialog[open]')).toBeNull();
      expect(files).toHaveLength(0);
      const question = find(root, 'bx-person-detail > bx-dialog dialog[open]');
      expect(question.textContent).toContain('changed in the meantime');
      expect(question.textContent).toContain('The file contains the data stored about Jonas');
      expect(question.textContent).not.toContain('text that staff or somebody else typed');
      expect(whole).not.toHaveBeenCalled();

      button(question, 'Export data').click();
      await settle();
      expect(files.map(file => file.name)).toEqual(['customer.json']);
      expect(whole.mock.calls.map(([customer]) => [customer.kind, customer.version])).toEqual([
        ['person', 2],
      ]);
      expect(one.mock.calls).toHaveLength(when === 'before the question' ? 0 : 1);
    },
  );

  it('asks about nobody while the list is of another version than the page', async () => {
    const harness = await personTesting();
    const customer = await fakePerson('jonas@example.invalid', { companyName: 'Acme GmbH' });
    const api = TestBed.inject(PeopleApi);
    const book = await firstValueFrom(api.persons(customer.id));
    jest.spyOn(api, 'persons').mockReturnValue(of({ ...book, version: book.version + 1 }));
    await harness.navigateByUrl('/customers/' + customer.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    find(root, '.contact tbody bx-menu-button button').click();
    await quiet(harness);
    expect(button(find(root, '.contact tbody'), 'Export data').disabled).toBe(true);
    expect(find(root, '.contact').textContent).toContain('This customer has changed');
  });

  it('confirms nobody while the person cannot be read again', async () => {
    const { root, files, id, second, settle } = await company();
    const api = TestBed.inject(PeopleApi);
    const dialog = await ask(root, settle);
    await corrected(id, second);
    jest.spyOn(api, 'persons').mockReturnValue(throwError(() => new ApiError(500)));
    button(dialog, 'Export data').click();
    await settle();
    expect(find(dialog, 'bx-alert[tone="error"], bx-alert').textContent).toContain('Try again');
    expect(button(dialog, 'Export data').disabled).toBe(true);
    expect(files).toHaveLength(0);
  });

  it.each([
    [0, 'It has no contact persons (0).'],
    [1, 'the only contact person of the company (1)'],
    [2, 'contains all contact persons of the company (2)'],
  ])('asks before the file of a company with %i contact persons', async (count, text) => {
    const { root, files, settle } = await company(count);
    const whole = jest.spyOn(TestBed.inject(PeopleApi), 'export');
    button(find(root, '.actions'), 'Export data').click();
    await settle();
    const question = find(root, 'bx-person-detail > bx-dialog dialog[open]');
    expect(question.textContent).toContain(text);
    expect(whole).not.toHaveBeenCalled();
    button(question, 'Export data').click();
    await settle();
    expect(files.map(file => file.name)).toEqual(['customer.json']);
  });

  it('asks again with the new number when a colleague added somebody meanwhile', async () => {
    const { root, files, id, settle } = await company(1);
    const api = TestBed.inject(PeopleApi);
    button(find(root, '.actions'), 'Export data').click();
    await settle();
    const question = (): HTMLElement => find(root, 'bx-person-detail > bx-dialog dialog[open]');
    expect(question().textContent).toContain('the only contact person of the company (1)');

    const customer = await firstValueFrom(api.one(id));
    await firstValueFrom(api.addPerson(customer, { firstName: 'Mara', lastName: 'Winter' }));
    button(question(), 'Export data').click();
    await settle();
    expect(files).toHaveLength(0);
    expect(question().textContent).toContain('changed in the meantime');
    expect(question().textContent).toContain('all contact persons of the company (2)');

    button(question(), 'Export data').click();
    await settle();
    expect(files.map(file => file.name)).toEqual(['customer.json']);
  });
});
