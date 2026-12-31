import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  type AdminMe,
  ApiClient,
  ApiError,
  AuthApi,
  MUTATION_DEADLINE_MS,
  type OperatorAdmin,
  OperatorAdminApi,
  type OperatorPreview,
  provideApi,
  SiteApi,
  type SitePublic,
} from '@basic/api';
import {
  FAKE_ADMIN,
  FAKE_API_OPTIONS,
  FAKE_OPERATOR,
  FAKE_OPERATOR_RULES,
  FakeOperatorAdminApi,
} from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { firstValueFrom, Observable, of, switchMap, throwError, timer } from 'rxjs';

import { answered, holdClock } from '../../../../testing/clock';
import { polyfillDialog } from '../../../../testing/dialog';
import { find } from '../../../../testing/dom';

import { AdminOperator } from './operator';

const READER: AdminMe = { ...FAKE_ADMIN, permissions: ['me.read', 'operator.read'] };

/** Public module state for the footer inside the debounced operator preview. */
const SITE: SitePublic = {
  siteName: 'Operator test',
  defaultLocale: 'en',
  locales: ['en'],
  modules: ['contact'],
  theme: { seeds: { primary: null, secondary: null, tertiary: null }, fontPreset: null },
  legal: { templateNotice: false },
};

let host: HTMLElement;
let detect: () => void;

async function update(): Promise<void> {
  for (let round = 0; round < 4; round++) {
    detect();
    await new Promise(resolve => setTimeout(resolve));
  }
  detect();
}

async function render(
  account: AdminMe = FAKE_ADMIN,
  locale: Locale = 'en',
): Promise<{ api: FakeOperatorAdminApi; page: AdminOperator }> {
  TestBed.configureTestingModule({
    providers: [
      provideApi(),
      provideHttpClientTesting(),
      provideRouter([]),
      { provide: AuthApi, useValue: { me: () => of(account) } },
      { provide: SiteApi, useValue: { get: () => of(SITE) } },
      { provide: OperatorAdminApi, useClass: FakeOperatorAdminApi },
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminSession).load();
  await TestBed.inject(AdminLanguage).choose(locale);
  const fixture = TestBed.createComponent(AdminOperator);

  host = fixture.nativeElement as HTMLElement;
  detect = () => fixture.detectChanges();
  await update();

  return {
    api: TestBed.inject(OperatorAdminApi) as FakeOperatorAdminApi,
    page: fixture.componentInstance,
  };
}

const texts = (selector: string): string[] =>
  Array.from(host.querySelectorAll(selector)).map(element => element.textContent?.trim() ?? '');

/** The form field whose label reads `label`. */
function field(label: string): HTMLElement {
  const match = Array.from(host.querySelectorAll<HTMLElement>('bx-form-field')).find(
    element =>
      element
        .querySelector('label')
        ?.textContent?.trim()
        .replace(/\s*\*$/, '') === label,
  );

  if (match === undefined) {
    throw new Error(`no field labelled "${label}"`);
  }

  return match;
}

const control = (label: string): HTMLInputElement =>
  find<HTMLInputElement>(field(label), 'input, select, textarea');
const isRequired = (label: string): boolean => control(label).required;

async function type(element: HTMLInputElement | HTMLSelectElement, value: string): Promise<void> {
  element.value = value;
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input'));
  await update();
}

function fieldset(legend: string): HTMLElement {
  const match = Array.from(host.querySelectorAll<HTMLElement>('fieldset')).find(
    element => element.querySelector('legend')?.textContent?.trim() === legend,
  );

  if (match === undefined) {
    throw new Error(`no fieldset "${legend}"`);
  }

  return match;
}

function button(text: string, root: ParentNode = host): HTMLButtonElement {
  const match = Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
    element => (element.textContent?.trim() ?? element.getAttribute('aria-label')) === text,
  );
  return match ?? find<HTMLButtonElement>(root, `button[aria-label="${text}"]`);
}

async function submit(): Promise<void> {
  find<HTMLFormElement>(host, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
  await update();
}

beforeAll(() => polyfillDialog());
afterEach(() => {
  jest.useRealTimers();
  localStorage.clear();
  jest.restoreAllMocks();
});

describe('AdminOperator', () => {
  it('renders the eight sections with their fields from the record', async () => {
    await render();

    expect(texts('form > section > h2')).toEqual([
      'Company',
      'People and roles',
      'Address',
      'Public contacts',
      'Internal recipients',
      'Mail transport',
      'Legal details',
      'Website development and agency',
    ]);
    expect(control('Legal name').value).toBe('Demo Studio GmbH');
    expect(control('City').value).toBe('Dormagen');
    expect(control('Legal form').value).toBe('gmbh');
  });

  it.each([
    ['de', 'Unternehmen', 'Rechtlicher Name'],
    ['pl', 'Firma', 'Nazwa prawna'],
    ['fr', 'Entreprise', 'Raison sociale'],
    ['es', 'Empresa', 'Razón social'],
    ['nl', 'Bedrijf', 'Statutaire naam'],
    ['it', 'Azienda', 'Ragione sociale'],
  ] as const)('speaks %s', async (locale, section, label) => {
    await render(FAKE_ADMIN, locale);

    expect(texts('form > section > h2')[0]).toBe(section);
    expect(control(label).value).toBe('Demo Studio GmbH');
  });

  it('adds and removes internal recipient addresses, keeping one row', async () => {
    const { api } = await render();
    const list = fieldset('Recipients of contact requests');
    const save = jest.spyOn(api, 'save');

    button('Add address', list).click();
    await update();
    expect(list.querySelectorAll('input[type="email"]')).toHaveLength(2);
    await type(find<HTMLInputElement>(list, '.row:last-of-type input'), 'second@internal.invalid');
    button('Remove address 1', list).click();
    await update();

    expect(
      Array.from(list.querySelectorAll<HTMLInputElement>('input')).map(input => input.value),
    ).toEqual(['second@internal.invalid']);
    expect(button('Remove address 1', list).disabled).toBe(true);
    await submit();
    expect(save.mock.calls[0]?.[0].contactRecipients).toEqual(['second@internal.invalid']);
  });

  it('marks the register details required as soon as the legal form needs them', async () => {
    await render();
    await type(control('Legal form'), 'sole_proprietor');

    expect(isRequired('Register court')).toBe(false);
    expect(isRequired('Register number')).toBe(false);

    await type(control('Legal form'), 'gmbh');

    expect(isRequired('Register court')).toBe(true);
    expect(isRequired('Register number')).toBe(true);
    expect(field('Register court').querySelector('.marker, [aria-hidden="true"]')).not.toBeNull();
  });

  it('reveals and requires the person responsible for content for an editorial offering', async () => {
    await render();

    expect(texts('legend')).not.toContain('Person responsible for content');
    expect(
      Array.from(host.querySelectorAll('label')).map(label => label.textContent?.trim()),
    ).not.toContain('Address of the person responsible for content');

    await type(control('Offering'), 'editorial');
    const person = fieldset('Person responsible for content');

    expect(find<HTMLInputElement>(person, 'input[type="text"]').required).toBe(true);
    expect(control('Address of the person responsible for content')).toBeDefined();
  });

  it('shows the owner on a role held by the owner and keeps a copy once unticked', async () => {
    const { api } = await render();
    const contact = fieldset('Contact person');
    const tick = find<HTMLInputElement>(contact, 'input[type="checkbox"]');
    const name = (): HTMLInputElement => find<HTMLInputElement>(contact, 'input[type="text"]');

    expect(tick.checked).toBe(true);
    expect(name().disabled).toBe(true);
    expect(name().value).toBe('Alex Demo');

    tick.click();
    await update();

    expect(name().disabled).toBe(false);
    expect(name().value).toBe('Alex Demo');

    await type(find<HTMLInputElement>(fieldset('Owner'), 'input[type="text"]'), 'Robin Owner');

    expect(name().value).toBe('Alex Demo');
    const save = jest.spyOn(api, 'save');

    await submit();
    expect(save.mock.calls[0]?.[0].contactPerson).toEqual({
      name: 'Alex Demo',
      email: 'canary-owner-private@owner.invalid',
      phone: '+49 151 5550101',
    });
    expect(save.mock.calls[0]?.[0].owner.name).toBe('Robin Owner');
  });

  it('places every violation of a 422 on its field and lists them in a summary that takes the focus', async () => {
    const { api } = await render();

    jest.spyOn(api, 'save').mockReturnValue(
      timer(0).pipe(
        switchMap(() =>
          throwError(
            () =>
              new ApiError(422, {
                violations: [
                  { field: 'city', code: 'too_long' },
                  { field: 'owner', code: 'required' },
                  { field: 'systemRecipients', code: 'invalid' },
                  { field: 'legalName', code: 'invalid' },
                ],
              }),
          ),
        ),
      ),
    );
    await submit();

    expect(field('City').textContent).toContain('This value is too long.');
    expect(field('Legal name').textContent).toContain('This value is not valid.');
    expect(fieldset('Owner').textContent).toContain('This field is required.');
    expect(fieldset('Recipients of system notices').textContent).toContain(
      'This value is not valid.',
    );
    expect(texts('bx-alert').join()).toContain('Please check the marked fields.');
    await new Promise(resolve => setTimeout(resolve));
    await update();
    const summary = find(host, '.summary');

    expect(document.activeElement).toBe(summary);
    expect(texts('.summary li').map(text => text.replace(/\s+/g, ' '))).toEqual([
      'Legal name: This value is not valid.',
      'Owner: Name: This field is required.',
      'City: This value is too long.',
      'Recipients of system notices: Address 1: This value is not valid.',
    ]);
  });

  it('moves the focus to the field of a summary link', async () => {
    const { api } = await render();

    jest
      .spyOn(api, 'save')
      .mockReturnValue(
        throwError(() => new ApiError(422, { violations: [{ field: 'city', code: 'too_long' }] })),
      );
    await submit();
    const link = find<HTMLAnchorElement>(host, '.summary a');

    expect(link.getAttribute('href')).toMatch(new RegExp(`#${control('City').id}$`));
    link.click();
    await update();
    expect(document.activeElement).toBe(control('City'));
  });

  it('names a list-level problem by its own label, not by its section', async () => {
    jest.spyOn(FakeOperatorAdminApi.prototype, 'rules').mockReturnValue(
      of({
        ...FAKE_OPERATOR_RULES,
        required: [...FAKE_OPERATOR_RULES.required, 'representatives'],
      }),
    );
    await render();
    button('Remove representative 1').click();
    await update();
    await submit();

    expect(texts('.summary li').map(text => text.replace(/\s+/g, ' '))).toContain(
      'Representative 1: This field is required.',
    );
  });

  it('lists a section navigation whose link moves the focus to the heading of the section', async () => {
    await render();

    expect(texts('nav.sections a')).toEqual([
      'Company',
      'People and roles',
      'Address',
      'Public contacts',
      'Internal recipients',
      'Mail transport',
      'Legal details',
      'Website development and agency',
    ]);
    find<HTMLAnchorElement>(host, 'nav.sections li:nth-child(3) a').click();
    expect(document.activeElement).toBe(find(host, '#operator-address'));
  });

  it('saves the draft and reports it', async () => {
    const { api } = await render();

    await type(control('City'), 'Hamburg');
    expect(texts('.status')).toEqual([expect.stringMatching(/^[1-9]\d* unsaved changes?$/)]);
    await submit();

    await expect(new Promise(resolve => api.get().subscribe(resolve))).resolves.toMatchObject({
      city: 'Hamburg',
    });
    expect(texts('.status')).toEqual(['No changes']);
  });

  it.each(['retry', 'reload'] as const)(
    'releases a pending save at the client deadline, retains the draft and offers %s',
    async action => {
      const { api, page } = await render();
      const client = TestBed.inject(ApiClient);
      const http = TestBed.inject(HttpTestingController);
      const save = jest
        .spyOn(api, 'save')
        .mockImplementation(record => client.put('/api/admin/operator', record));
      await type(control('City'), 'Deadline draft');
      const saveButton = button('Save');
      jest.useFakeTimers();
      try {
        find<HTMLFormElement>(host, 'form').dispatchEvent(
          new Event('submit', { cancelable: true }),
        );
        await jest.advanceTimersByTimeAsync(0);
        detect();
        const pending = http.expectOne('/api/admin/operator');
        expect(saveButton.getAttribute('aria-busy')).toBe('true');
        await jest.advanceTimersByTimeAsync(MUTATION_DEADLINE_MS - 1);
        detect();
        expect(saveButton.getAttribute('aria-busy')).toBe('true');
        await jest.advanceTimersByTimeAsync(1);
        detect();
        expect(pending.cancelled).toBe(true);
      } finally {
        jest.useRealTimers();
      }
      await update();
      expect(button('Retry save').disabled).toBe(false);
      expect(button('Retry save').getAttribute('aria-busy')).toBeNull();
      expect(button('Reload saved details').disabled).toBe(false);
      expect(control('City').value).toBe('Deadline draft');
      expect(texts('.status')).toEqual([expect.stringMatching(/^[1-9]\d* unsaved changes?$/)]);
      expect(texts('bx-alert').join(' ')).toContain('The save outcome is unknown.');
      const leaving = page.canLeave();
      await update();
      // Answer the leave guard without changing the route or the draft.
      button('Stay').click();
      expect(await leaving).toBe(false);
      await update();
      if (action === 'retry') {
        button('Retry save').click();
        await update();
        const retry = http.expectOne('/api/admin/operator');
        const body = retry.request.body as OperatorAdmin;
        expect(body.city).toBe('Deadline draft');
        retry.flush(body);
        await update();
        expect(save).toHaveBeenCalledTimes(2);
        expect(control('City').value).toBe('Deadline draft');
      } else {
        button('Reload saved details').click();
        await update();
        expect(control('City').value).toBe('Dormagen');
        expect(save).toHaveBeenCalledTimes(1);
      }
      expect(texts('.status')).toEqual(['No changes']);
      expect(texts('bx-alert').join(' ')).not.toContain('The save outcome is unknown.');
      http.verify();
    },
  );

  it('asks before leaving with unsaved changes', async () => {
    const { page } = await render();

    expect(page.canLeave()).toBe(true);
    await type(control('City'), 'Hamburg');
    const leaving = page.canLeave();

    await update();
    const dialog = find<HTMLDialogElement>(host, 'dialog');

    expect(dialog.textContent).toContain('Discard changes?');
    button('Stay', dialog).click();
    await expect(leaving).resolves.toBe(false);

    const again = page.canLeave();

    await update();
    button('Discard and leave', dialog).click();
    await expect(again).resolves.toBe(true);
  });

  it('shows a reader the details read-only without a save button', async () => {
    const { api } = await render(READER);

    expect(control('City').readOnly).toBe(true);
    expect(control('Legal form').disabled).toBe(true);
    expect(control('Offering').disabled).toBe(true);
    expect(texts('bx-alert').join()).toContain('You may read these details but not change them.');
    expect(host.querySelector('button[type="submit"], bx-section-footer')).toBeNull();
    expect(() => button('Add address')).toThrow();
    expect(api).toBeInstanceOf(FakeOperatorAdminApi);
  });

  it('offers to try again when the details cannot be loaded', async () => {
    TestBed.overrideProvider(FAKE_API_OPTIONS, { useValue: { delayMs: 0, failWith: 503 } });
    await render();

    expect(texts('bx-alert')[0]).toContain('Not loaded');
    expect(FAKE_OPERATOR.city).toBe('Dormagen');
  });

  it('keeps input made while a save is on its way, unsaved', async () => {
    const { api } = await render();
    let answer: (record: OperatorAdmin) => void = () => undefined;

    jest.spyOn(api, 'save').mockImplementation(
      () =>
        new Observable<OperatorAdmin>(subscriber => {
          answer = stored => {
            subscriber.next(stored);
            subscriber.complete();
          };
        }),
    );
    await type(control('City'), 'Hamburg');
    await submit();
    await type(control('City'), 'Munich');
    answer({ ...FAKE_OPERATOR, city: 'Hamburg' });
    await update();

    expect(control('City').value).toBe('Munich');
    expect(texts('.status')).toEqual([expect.stringMatching(/^[1-9]\d* unsaved changes?$/)]);
    await type(control('City'), 'Hamburg');
    expect(texts('.status')).toEqual(['No changes']);
  });

  it('does not check the own details of a role once it is held by the owner', async () => {
    const { api } = await render();
    const contact = fieldset('Contact person');
    const save = jest.spyOn(api, 'save');

    find<HTMLInputElement>(contact, 'input[type="checkbox"]').click();
    await update();
    await type(find<HTMLInputElement>(contact, 'input[type="email"]'), 'not-an-address');
    find<HTMLInputElement>(contact, 'input[type="checkbox"]').click();
    await update();
    await submit();

    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].contactPerson).toEqual({ sameAs: 'owner' });
  });

  it('saves after a 422 on a role that is then held by the owner', async () => {
    const { api } = await render();
    const contact = fieldset('Contact person');
    const save = jest.spyOn(api, 'save');

    find<HTMLInputElement>(contact, 'input[type="checkbox"]').click();
    await update();
    save.mockReturnValueOnce(
      timer(0).pipe(
        switchMap(() =>
          throwError(
            () =>
              new ApiError(422, {
                violations: [{ field: 'contactPerson.email', code: 'invalid' }],
              }),
          ),
        ),
      ),
    );
    await submit();
    expect(contact.textContent).toContain('This value is not valid.');

    find<HTMLInputElement>(contact, 'input[type="checkbox"]').click();
    await update();
    await submit();

    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]?.[0].contactPerson).toEqual({ sameAs: 'owner' });
    expect(texts('.status')).toEqual(['No changes']);
  });

  it('places a violation of a sent list entry on the form row it came from', async () => {
    const { api } = await render();
    const list = fieldset('Recipients of moderation notices');
    const save = jest.spyOn(api, 'save');

    button('Add address', list).click();
    await update();
    await type(find<HTMLInputElement>(list, '.row:last-of-type input'), 'second@internal.invalid');
    save.mockReturnValueOnce(
      timer(0).pipe(
        switchMap(() =>
          throwError(
            () =>
              new ApiError(422, {
                violations: [{ field: 'moderationRecipients.0', code: 'invalid' }],
              }),
          ),
        ),
      ),
    );
    await submit();
    await new Promise(resolve => setTimeout(resolve));

    const rows = list.querySelectorAll('.row');

    expect(save.mock.calls[0]?.[0].moderationRecipients).toEqual(['second@internal.invalid']);
    expect(rows[0]?.textContent).not.toContain('This value is not valid.');
    expect(rows[1]?.textContent).toContain('This value is not valid.');
    find<HTMLAnchorElement>(host, '.summary a').click();
    expect(document.activeElement).toBe(rows[1]?.querySelector('input'));
  });

  it('previews footer and legal notice from the unsaved draft, without internal fields', async () => {
    holdClock();
    const { api } = await answered(render());
    const save = jest.spyOn(api, 'save');
    const preview = jest.spyOn(api, 'preview');

    await type(control('City'), 'Hamburg');
    await jest.advanceTimersByTimeAsync(400);
    await answered(update());
    const panel = find(host, 'bx-operator-preview');

    expect(find(panel, 'bx-operator-block').textContent).toContain('41542 Hamburg');
    expect(find(panel, 'bx-rich-text').textContent).toContain('41542 Hamburg');
    expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ city: 'Hamburg' }), 'en');
    expect(save).not.toHaveBeenCalled();
    for (const canary of ['internal.invalid', 'owner.invalid', '+49 151 5550101']) {
      expect(panel.innerHTML).not.toContain(canary);
    }
  });

  it('shows only the public fields of a preview answer', async () => {
    holdClock();
    const { api } = await answered(render());

    jest.spyOn(api, 'preview').mockReturnValue(
      of({
        operator: {
          legalName: 'Demo Studio GmbH',
          tradeName: null,
          contacts: {},
          contactRecipients: ['leak@internal.invalid'],
        } as unknown as OperatorPreview['operator'],
        legalNotice: {
          slug: 'legal-notice',
          locale: 'en',
          title: 'Legal notice',
          bodyHtml: '<p>Demo</p>',
          updatedAt: '2026-10-29T00:00:00Z',
        },
      }),
    );
    await type(control('City'), 'Hamburg');
    await jest.advanceTimersByTimeAsync(400);
    await answered(update());

    expect(find(host, 'bx-operator-preview').textContent).toContain('Demo Studio GmbH');
    expect(find(host, 'bx-operator-preview').innerHTML).not.toContain('leak@internal.invalid');
  });

  it('accepts a required list whose address is not in the first row', async () => {
    const { api } = await render();
    const list = fieldset('Recipients of contact requests');
    const save = jest.spyOn(api, 'save');

    button('Add address', list).click();
    await update();
    await type(find<HTMLInputElement>(list, '.row:last-of-type input'), 'second@internal.invalid');
    await type(find<HTMLInputElement>(list, '.row:first-of-type input'), '');
    await submit();

    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].contactRecipients).toEqual(['second@internal.invalid']);
  });

  it('marks the first row of a required list without any address', async () => {
    const { api } = await render();
    const list = fieldset('Recipients of contact requests');
    const save = jest.spyOn(api, 'save');

    await type(find<HTMLInputElement>(list, '.row:first-of-type input'), ' ');
    await submit();

    expect(save).not.toHaveBeenCalled();
    expect(find(list, '.row').textContent).toContain('This field is required.');
  });
});

it('keeps the developer fields optional, preserves them when the company is cleared and previews both placements', async () => {
  holdClock();
  const { api } = await answered(render());
  const section = find(host, 'section[aria-labelledby="operator-developer"]');
  const input = (index: number): HTMLInputElement => {
    const element = section.querySelectorAll<HTMLInputElement>('input')[index];
    if (!element) throw new Error('Missing developer field');
    return element;
  };
  expect(section.querySelectorAll('input')).toHaveLength(8);
  expect(Array.from(section.querySelectorAll('input')).every(element => !element.required)).toBe(
    true,
  );
  expect(section.textContent).toContain('Optional. Name the agency');
  await type(input(0), 'Draft Agency');
  await type(input(4), 'de');
  await type(input(5), '+49 30 5550142');
  await type(input(6), 'credit@example.org');
  await type(input(7), 'https://agency.example.org');
  await answered(submit());
  const saved = await answered(firstValueFrom(api.get()));
  expect(saved.developerCountryCode).toBe('DE');
  await jest.advanceTimersByTimeAsync(400);
  await answered(update());
  expect(host.querySelector('bx-operator-preview bx-developer-credit')?.textContent).toContain(
    'Draft Agency',
  );
  expect(host.querySelector('bx-operator-preview bx-developer-imprint')?.textContent).toContain(
    'Draft Agency',
  );
  await type(input(0), '');
  await answered(submit());
  const cleared = await answered(firstValueFrom(api.get()));
  expect(cleared.developerCompany).toBeNull();
  expect(cleared.developerEmail).toBe('credit@example.org');
});

it.each([
  [0, 'x'.repeat(256), 'This value is too long.'],
  [4, 'ZZZ', 'This value does not have the expected format.'],
  [5, '123456', 'This value does not have the expected format.'],
  [5, '+49 30 ext. 1234', 'This value does not have the expected format.'],
  [6, 'not-an-email', 'Enter a valid e-mail address.'],
  [7, 'http://agency.example.org', 'This value does not have the expected format.'],
] as const)('refuses malformed developer input in field %i', async (index, value, message) => {
  const { api } = await render();
  const save = jest.spyOn(api, 'save');
  const section = find(host, 'section[aria-labelledby="operator-developer"]');
  const input = section.querySelectorAll<HTMLInputElement>('input')[index];
  if (!input) throw new Error('Missing developer field');
  await type(input, value);
  await submit();
  expect(save).not.toHaveBeenCalled();
  expect(input.closest('bx-form-field')?.textContent).toContain(message);
});

it('shows field-specific developer errors from server violations in the summary', async () => {
  const { api } = await render();
  jest.spyOn(api, 'save').mockReturnValue(
    throwError(
      () =>
        new ApiError(422, {
          violations: [
            { field: 'developerCountryCode', code: 'invalid' },
            { field: 'developerEmail', code: 'invalid' },
          ],
        }),
    ),
  );
  await type(control('Legal name'), 'Changed');
  await submit();
  const section = find(host, 'section[aria-labelledby="operator-developer"]');
  expect(section.textContent).toContain('This value does not have the expected format.');
  expect(section.textContent).toContain('Enter a valid e-mail address.');
  expect(find(host, '.summary').textContent).toContain('Country code (ISO, e.g. DE)');
  expect(find(host, '.summary').textContent).toContain('E-mail address');
});
