import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthApi, OperatorAdminApi, SiteApi } from '@basic/api';
import { FAKE_ADMIN, FAKE_API_OPTIONS, FakeAuthApi, FakeOperatorAdminApi } from '@basic/api/fake';
import { AdminLogin, AdminSession } from '@basic/contexts/accounts/admin/auth';
import { ContactApi, ContactForm } from '@basic/contexts/contact';
import { AdminOperator } from '@basic/contexts/website/admin/operator';
import { SITE_NAME_FALLBACK } from '@basic/contexts/website/admin/site';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco, provideTranslocoScope } from '@jsverse/transloco';
import { firstValueFrom, of } from 'rxjs';

import { find, frame } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { EXAMPLE_FORMS, type ExampleState } from './form-examples';
import { StyleguideFormExamples } from './styleguide-form-examples';

@Component({
  imports: [StyleguideFormExamples],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-form-examples />',
})
class Host {}

// the parts of the catalogues the copy tests read
interface Texts {
  readonly forms: {
    readonly examples: {
      readonly signIn: Record<string, unknown>;
      readonly operator: Record<string, unknown>;
    };
  };
  readonly auth: { readonly login: Record<string, unknown> };
  readonly operator: Record<string, unknown>;
}

interface Rendered {
  readonly fixture: ComponentFixture<Host>;
  readonly root: HTMLElement;
  readonly choose: (form: string, state: ExampleState) => Promise<void>;
}

async function render(): Promise<Rendered> {
  TestBed.configureTestingModule({ providers: [provideCoreTexts(), provideRouter([])] });
  await useLanguage();

  const fixture = TestBed.createComponent(Host);
  const root = fixture.nativeElement as HTMLElement;

  await fixture.whenStable();
  fixture.detectChanges();

  return {
    fixture,
    root,
    choose: async (form, state) => {
      find(root, `[data-testid="example-${form}-state"] [data-state="${state}"] button`).click();
      fixture.detectChanges();
      await fixture.whenStable();
      await frame();
      fixture.detectChanges();
    },
  };
}

/**
 * The named controls of a form (name, type, autocomplete, required, rows) and the addresses of its links; hidden fields
 * and the honeypot are no fields, and a link that stays on the example (`#…`) has no address of the real page.
 */
function controls(root: ParentNode): string[] {
  const fields = Array.from(
    root.querySelectorAll<HTMLInputElement>('input[name], textarea[name]'),
    control => control,
  )
    .filter(control => control.type !== 'hidden' && control.getAttribute('aria-hidden') !== 'true')
    .map(control =>
      [
        control.name,
        control.type,
        control.getAttribute('autocomplete') ?? '',
        control.required,
        control.getAttribute('rows') ?? '',
      ].join(' '),
    );
  const links = Array.from(root.querySelectorAll('form a[href]'), link =>
    link.getAttribute('href'),
  );

  return [...fields, ...links.map(href => `link ${href}`)];
}

describe('StyleguideFormExamples', () => {
  it('holds the texts of the real sign-in page in every language', async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const [styleguide, admin] = await Promise.all([
        import(`@basic/i18n/${locale}/styleguide.json`) as Promise<{ default: Texts }>,
        import(`@basic/i18n/${locale}/core.json`) as Promise<{ default: Texts }>,
      ]);
      const { title: _title, when: _when, ...copied } = styleguide.default.forms.examples.signIn;
      const { email, password, submit, error, refused, forgot } = admin.default.auth.login;

      expect({ locale, copied }).toEqual({
        locale,
        copied: { email, password, submit, error, refused, forgot },
      });
    }
  });

  it('holds the texts of the real operator page in every language', async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const [styleguide, admin] = await Promise.all([
        import(`@basic/i18n/${locale}/styleguide.json`) as Promise<{ default: Texts }>,
        import(`@basic/i18n/${locale}/admin.json`) as Promise<{ default: Texts }>,
      ]);
      const {
        title: _t,
        when: _w,
        note: _n,
        noteMore: _nm,
        values: _v,
        ...copied
      } = styleguide.default.forms.examples.operator;
      const real = Object.fromEntries(
        Object.keys(copied).map(key => [key, admin.default.operator[key]]),
      );

      expect(Object.keys(copied).length).toBe(16);
      expect({ locale, copied }).toEqual({ locale, copied: real });
    }
  });

  it('gives each example form a section with heading, "When to use", a state switch, notes and code', async () => {
    const { root } = await render();

    for (const { id } of EXAMPLE_FORMS) {
      const section = find(root, `section#forms-${id}`);

      expect(section.getAttribute('data-visual')).toBe(`forms-${id}`);
      expect(section.querySelector('h2')?.textContent?.trim().length).toBeGreaterThan(3);
      expect(section.querySelector('.when')?.textContent?.trim().length).toBeGreaterThan(30);
      expect(
        Array.from(section.querySelectorAll(`[data-testid="example-${id}-state"] button`), button =>
          button.getAttribute('aria-pressed'),
        ),
      ).toEqual(['true', 'false', 'false', 'false', 'false']);
      expect(section.querySelectorAll('bx-styleguide-notes li').length).toBe(
        id === 'operator' ? 5 : 3,
      );
      expect(section.querySelector('details pre code')?.textContent).toContain(
        { contact: 'bx-contact-form', 'sign-in': 'AdminLogin', operator: 'AdminOperator' }[id],
      );
    }
  });

  it('keeps safe POST markup and cancels submissions without sending the example values', async () => {
    const { root, choose } = await render();

    for (const { id } of EXAMPLE_FORMS) {
      await choose(id, 'filled');
    }

    const forms = Array.from(root.querySelectorAll('form'));

    expect(forms.length).toBe(EXAMPLE_FORMS.length);
    expect(forms.map(form => [form.getAttribute('action'), form.getAttribute('method')])).toEqual(
      EXAMPLE_FORMS.map(() => ['#', 'post']),
    );
    expect(root.querySelectorAll('button[type="submit"], input[type="submit"]').length).toBe(0);

    // a submit (Enter in a field, a script) is cancelled before the browser could send anything
    const submits = forms.map(form => {
      const event = new Event('submit', { cancelable: true });

      form.dispatchEvent(event);

      return event.defaultPrevented;
    });

    expect(submits).toEqual(EXAMPLE_FORMS.map(() => true));
    expect(
      Array.from(root.querySelectorAll('[data-testid="example-contact-state"] button'), button =>
        button.getAttribute('aria-pressed'),
      ),
    ).toEqual(['false', 'true', 'false', 'false', 'false']);
  });

  // #706: one representative smoke case; translation completeness is checked statically.
  it('renders a filled contact example without a raw text key', async () => {
    const { root, choose } = await render();

    await choose('contact', 'filled');

    expect(find(root, '[data-testid="example-contact"]').textContent ?? '').not.toMatch(
      /\b(styleguide|contact)\.[a-z]/,
    );
  });

  it('starts empty and fills, marks, sends and refuses on the chosen state', async () => {
    const { root, choose } = await render();
    const frameOf = (): HTMLElement => find(root, '[data-testid="example-contact"]');
    const values = (): string[] =>
      Array.from(
        frameOf().querySelectorAll<HTMLInputElement>('input:not([type="checkbox"]), textarea'),
        c => c.value,
      );

    expect(values()).toEqual(['', '', '', '']);
    expect(frameOf().querySelectorAll('[aria-invalid="true"]').length).toBe(0);

    await choose('contact', 'filled');
    expect(values()).toEqual([
      'Alex Example',
      'alex@example.com',
      'Opening hours',
      'Hello, are you also open on Saturdays? Kind regards, Alex',
    ]);
    expect(frameOf().querySelector('input[type="checkbox"]')).toBeNull();
    expect(frameOf().textContent).toContain(
      'Your details are used to answer your request. Details:',
    );

    await choose('contact', 'invalid');
    expect(frameOf().querySelectorAll('[aria-invalid="true"]').length).toBe(3);
    expect(frameOf().textContent).toContain('Please enter a valid e-mail address.');
    const privacyLink = frameOf().querySelector('#example-contact-privacy a');
    expect(privacyLink?.getAttribute('href')).toBe('/en/privacy');

    const name = find<HTMLInputElement>(frameOf(), 'input[name="name"]');

    name.value = 'typed';
    name.dispatchEvent(new Event('input'));
    await choose('contact', 'submitting');
    // a new state starts from the made-up values again
    expect(values()[0]).toBe('Alex Example');
    expect(find(frameOf(), 'form').getAttribute('aria-busy')).toBe('true');
    expect(find(frameOf(), 'button').getAttribute('aria-busy')).toBe('true');
    // as the real contact form, the button is disabled while it sends (the sign-in only shows the spinner)
    expect(find<HTMLButtonElement>(frameOf(), 'button').disabled).toBe(true);
    await choose('sign-in', 'submitting');
    expect(find<HTMLButtonElement>(root, '[data-testid="example-sign-in"] button').disabled).toBe(
      false,
    );

    await choose('contact', 'error');
    expect(find(frameOf(), 'bx-alert').textContent).toContain('The message could not be sent');
    expect(find(frameOf(), 'bx-alert [role]').getAttribute('role')).toBe('alert');
    expect(find(frameOf(), 'form').getAttribute('aria-busy')).toBeNull();
  });

  it('keeps every example state free of contact presentation overrides', async () => {
    const { root, choose } = await render();
    for (const { id } of EXAMPLE_FORMS) {
      for (const state of ['empty', 'filled', 'invalid', 'submitting', 'error'] as const) {
        await choose(id, state);
        expect(
          find(root, `[data-testid="example-${id}"]`).querySelector(
            '[data-surface], [data-density], .contact-presentation',
          ),
        ).toBeNull();
      }
    }
  });

  it('keeps the fields of the contact example equal to those of the real contact form', async () => {
    const { root } = await render();
    const example = controls(find(root, '[data-testid="example-contact"]'));

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        provideRouter([]),
        {
          provide: SiteApi,
          useValue: {
            get: () => of({ modules: ['contact'], contact: { requireAcknowledgement: false } }),
          },
        },
        { provide: ContactApi, useValue: { token: () => of(null) } },
      ],
    });
    await useLanguage();

    const real = TestBed.createComponent(ContactForm);

    real.detectChanges();
    expect(example).toEqual(controls(real.nativeElement as HTMLElement));
  });

  it('keeps the fields of the sign-in example equal to those of the real sign-in page', async () => {
    const { root } = await render();
    const example = controls(find(root, '[data-testid="example-sign-in"]'));

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthApi, useClass: FakeAuthApi },
        { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
        { provide: SITE_NAME_FALLBACK, useValue: 'Acme' },
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
      ],
    });
    await TestBed.inject(AdminLanguage).follow('en');

    const real = TestBed.createComponent(AdminLogin);

    real.detectChanges();
    expect(example).toEqual(controls(real.nativeElement as HTMLElement));
  });

  it('keeps sections, fieldsets, fields and choices of the operator example equal to the real operator page', async () => {
    const { root, choose } = await render();

    await choose('operator', 'filled');

    const example = layout(find(root, '[data-testid="example-operator"]'));

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthApi, useValue: { me: () => of(FAKE_ADMIN) } },
        { provide: OperatorAdminApi, useClass: FakeOperatorAdminApi },
        { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
      ],
    });
    // the record of the example: no representative; everything else as the demo operator
    const api = TestBed.inject(OperatorAdminApi) as FakeOperatorAdminApi;

    await firstValueFrom(api.save({ ...(await firstValueFrom(api.get())), representatives: [] }));
    await TestBed.inject(AdminSession).load();
    await TestBed.inject(AdminLanguage).follow('en');

    const real = TestBed.createComponent(AdminOperator);

    for (let round = 0; round < 4; round++) {
      real.detectChanges();
      await frame();
    }

    expect(example).toEqual(layout(real.nativeElement as HTMLElement));
  });

  it('marks, sends and refuses the operator example as the real page does', async () => {
    const { root, choose } = await render();
    const example = (): HTMLElement => find(root, '[data-testid="example-operator"]');

    expect(find<HTMLSelectElement>(example(), 'select[name="legalForm"]').value).toBe('');
    await choose('operator', 'filled');
    expect(find<HTMLSelectElement>(example(), 'select[name="legalForm"]').value).toBe('gmbh');
    expect(
      Array.from(
        example().querySelectorAll<HTMLInputElement>('input:disabled'),
        input => input.value,
      ),
    ).toEqual(['Alex Example', 'Meßweg 7, 41542 Dormagen', 'alex@example.com', '+49 221 4710100']);

    await choose('operator', 'invalid');
    expect(example().querySelectorAll('[aria-invalid="true"]').length).toBe(3);
    expect(example().textContent).toContain('This value does not have the expected format.');
    expect(find(example(), 'bx-alert').textContent).toContain('Please check the marked fields.');

    await choose('operator', 'submitting');
    expect(
      find(example(), 'button.control, form > bx-button button').getAttribute('aria-busy'),
    ).toBe('true');
    expect(find<HTMLButtonElement>(example(), 'form > bx-button button').disabled).toBe(false);

    await choose('operator', 'error');
    expect(find(example(), 'bx-alert').textContent).toContain('The details could not be saved.');
  });

  it('labels the choices of the operator example in the active language', async () => {
    const { root, fixture } = await render();

    await useLanguage('de');
    for (let round = 0; round < 3; round++) {
      fixture.detectChanges();
      await fixture.whenStable();
      await frame();
    }

    const gmbh = find<HTMLOptionElement>(root, 'select[name="legalForm"] option[value="gmbh"]');
    const admin = (await import('@basic/i18n/de/admin.json')) as {
      default: { operator: { legalForm: Record<string, string> } };
    };

    expect(gmbh.textContent?.trim()).toBe(admin.default.operator.legalForm['gmbh']);
    expect(gmbh.textContent?.trim()).not.toBe('Limited liability company (GmbH)');
  });
});

/**
 * The structure of the operator form: section headings, legends, and each named control by the last part of its name
 * (the real form prefixes its path) with type, autocomplete, required, rows, label and the choices of a select.
 */
function layout(root: HTMLElement): string[] {
  const parts = Array.from(
    root.querySelectorAll<HTMLElement>(
      'form section > :is(h2, h3), legend, input[name], textarea[name], select[name]',
    ),
  );

  // the live preview of the real page is left out of the example (its note says so)
  return parts
    .filter(part => part.closest('bx-operator-preview') === null)
    .map(part => {
      if (
        !(
          part instanceof HTMLInputElement ||
          part instanceof HTMLTextAreaElement ||
          part instanceof HTMLSelectElement
        )
      ) {
        return `${part.tagName === 'LEGEND' ? 'legend' : 'heading'} ${part.textContent?.trim()}`;
      }

      const label = part.closest('bx-form-field')?.querySelector('label')?.textContent?.trim();
      const choices =
        part instanceof HTMLSelectElement
          ? Array.from(
              part.options,
              option => `${option.value}=${option.textContent?.trim()}`,
            ).join('|')
          : '';

      return [
        part.name.replace(/^.*form\d+\./, ''),
        part.type,
        part.getAttribute('autocomplete') ?? '',
        part.required,
        part.getAttribute('rows') ?? '',
        label,
        choices,
      ].join(' ');
    });
}
