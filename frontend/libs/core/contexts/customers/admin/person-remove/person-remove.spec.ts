import { TestBed } from '@angular/core/testing';
import { ToastService } from '@basic/components';
import { PeopleApi, type PersonMention } from '@basic/contexts/customers/api';
import { firstValueFrom, of } from 'rxjs';

import { find } from '../../../../testing/dom';
import { button, fakePerson, personTesting, quiet } from '../person-testing';

describe('a company and its contact person', () => {
  it('removes the contact person after the question and offers to add one', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const company = await fakePerson('jonas@example.invalid', {
      companyName: 'Acme GmbH',
      firstName: 'Jonas',
    });
    await harness.navigateByUrl('/customers/' + company.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    expect(find(root, '.contact').textContent).toContain('jonas@example.invalid');

    find(root, '.contact bx-table tbody bx-menu-button button').click();
    await quiet(harness);
    button(find(root, '.contact tbody'), 'Remove contact person').click();
    await quiet(harness);
    button(find(root, 'bx-person-remove dialog[open]'), 'Remove contact person').click();
    await quiet(harness);
    expect((await firstValueFrom(api.one(company.id))).mainPerson).toBeNull();

    // Without one, the fields stay away until staff ask for them.
    expect(root.querySelector('form input[type="email"]')).toBeNull();
    button(find(root, '.contact'), 'Add contact person').click();
    await quiet(harness);
    expect(root.querySelector('form input[type="email"]')).not.toBeNull();
  });

  const named = (place: PersonMention['place'], field: string, value: string): PersonMention => ({
    place,
    field,
    value,
    id: null,
    cleared: field === 'recipient',
  });
  it.each([
    [
      'names the texts that stay',
      [
        named('address', 'recipient', 'Jonas Beck'),
        named('contactDetail', 'label', 'Jonas mobile'),
        named('address', 'phone', '+49 1'),
      ],
      [
        'The name disappears from the addresses',
        'Contact detail: Jonas mobile',
        'Telephone number',
      ],
      'Jonas has been removed. Please check',
    ],
    [
      'says that nothing is left to do',
      [named('address', 'recipient', 'Jonas Beck')],
      ['The name disappears from the addresses'],
      'Jonas has been removed.',
    ],
    ['says that nothing names the person', [], ['No other entry'], 'Jonas has been removed.'],
  ] as const)('%s', async (_, items, shown, toast) => {
    const harness = await personTesting();
    const company = await fakePerson('jonas@example.invalid', {
      companyName: 'Acme GmbH',
      firstName: 'Jonas',
    });
    jest
      .spyOn(TestBed.inject(PeopleApi), 'mentions')
      .mockReturnValue(of({ items, free: [], leftOut: null, version: company.version }));
    await harness.navigateByUrl('/customers/' + company.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    find(root, '.contact bx-table tbody bx-menu-button button').click();
    await quiet(harness);
    button(find(root, '.contact tbody'), 'Remove contact person').click();
    await quiet(harness);
    const dialog = find(root, 'bx-person-remove dialog[open]');
    for (const text of shown) expect(dialog.textContent).toContain(text);
    expect(dialog.textContent).not.toContain('Jonas Beck');
    button(dialog, 'Remove contact person').click();
    await quiet(harness);
    const said = TestBed.inject(ToastService).toasts().at(-1)?.message ?? '';
    expect(toast.endsWith('.') ? said : said.slice(0, toast.length)).toBe(toast);
  });

  it('shows the person anew when a colleague changed them, and removes only that record', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const company = await fakePerson('jonas@example.invalid', {
      companyName: 'Acme GmbH',
      firstName: 'Jonas',
    });
    const remove = jest.spyOn(api, 'removePerson');
    await harness.navigateByUrl('/customers/' + company.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    const person = company.mainPerson?.id ?? '';
    await firstValueFrom(api.editPerson(company, person, { firstName: 'Nora' }));
    find(root, '.contact bx-table tbody bx-menu-button button').click();
    await quiet(harness);
    button(find(root, '.contact tbody'), 'Remove contact person').click();
    await quiet(harness);
    const dialog = find(root, 'bx-person-remove dialog[open]');
    expect(find(dialog, 'bx-alert').textContent).toContain('changed in the meantime');
    expect(dialog.textContent).toContain('Nora');
    expect(dialog.textContent).not.toContain('Jonas');

    // And once more after the question: the server refuses the version that was on the screen.
    await firstValueFrom(
      api.editPerson({ id: company.id, version: company.version + 1 }, person, {
        firstName: 'Ida',
      }),
    );
    button(dialog, 'Remove contact person').click();
    await quiet(harness);
    expect(remove.mock.calls[0]?.[0].version).toBe(company.version + 1);
    expect(dialog.textContent).toContain('This customer has changed');
  });

  it('removes nobody once the company has become a private customer', async () => {
    const harness = await personTesting();
    const api = TestBed.inject(PeopleApi);
    const company = await fakePerson('jonas@example.invalid', {
      companyName: 'Acme GmbH',
      firstName: 'Jonas',
    });
    const remove = jest.spyOn(api, 'removePerson');
    await harness.navigateByUrl('/customers/' + company.id);
    await quiet(harness);
    const root = harness.fixture.nativeElement as HTMLElement;
    find(root, '.contact bx-table tbody bx-menu-button button').click();
    await quiet(harness);
    await firstValueFrom(api.edit(company, { kind: 'person' }));
    button(find(root, '.contact tbody'), 'Remove contact person').click();
    await quiet(harness);
    const dialog = find(root, 'bx-person-remove dialog[open]');
    expect(dialog.textContent).toContain('This customer has changed');
    expect(dialog.textContent).not.toContain('The company');
    const commands = Array.from(dialog.querySelectorAll('button'), one => one.textContent?.trim());
    expect(commands).not.toContain('Remove contact person');
    button(dialog, 'Reload').click();
    await quiet(harness);
    expect(root.querySelector('bx-person-remove')).toBeNull();
    expect(remove).not.toHaveBeenCalled();
  });
});
