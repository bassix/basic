import { PLATFORM_ID, TransferState } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { ApiError, PublicModuleState, SiteApi, FORM_CHALLENGE, type FormToken } from '@basic/api';
import { Observable, Subject, of, throwError } from 'rxjs';

import { find } from '../../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';
import { CONTACT_CSRF_FIELD, ContactApi, type ContactRequest } from '../../api';
import { CONTACT_FORM_FIELDS, type ContactFormField } from '../contact-form-fields';
import { CONTACT_FORM_OPTIONS, type ContactFormOptions } from '../contact-form-options';
import { ContactSentStore } from '../contact-sent';

import { CONTACT_TOKEN_STATE, ContactForm } from './contact-form';

const NOW = new Date('2026-10-28T12:00:00Z');
const NOW_S = Math.floor(NOW.getTime() / 1000);
const TOKEN: FormToken = {
  ts0: NOW_S - 1,
  ts: NOW_S - 1,
  nonce: 'a'.repeat(32),
  sig: 'b'.repeat(64),
};
const SECOND: FormToken = { ...TOKEN, ts: NOW_S, nonce: 'c'.repeat(32), sig: 'd'.repeat(64) };
const VALID = {
  name: 'Jo Visitor',
  email: 'jo@example.org',
  subject: 'A question',
  message: 'I would like to know more about your offer.',
};

const expired = (): ApiError => new ApiError(422, { code: 'token_expired' });

/** The native control of a field (the `bx-` host carries the same `name` attribute). */
const native = (root: ParentNode, name: string): HTMLInputElement =>
  find<HTMLInputElement>(root, `input[name="${name}"], textarea[name="${name}"]`);

/** The two requests of the form, scripted per test: what the token GET answers, what each POST answers. */
class ApiStub {
  public readonly tokenCalls: (FormToken | undefined)[] = [];
  public readonly sendCalls: ContactRequest[] = [];
  /** A token, a failure, or a subject for an answer the test releases later. */
  public tokenAnswers: (FormToken | ApiError | Subject<FormToken>)[] = [TOKEN];
  public sendAnswers: (ApiError | null)[] = [];

  public token(previous?: FormToken): Observable<FormToken> {
    this.tokenCalls.push(previous);
    const answer = this.tokenAnswers.shift() ?? TOKEN;

    if (answer instanceof Subject) {
      return answer;
    }

    return answer instanceof ApiError ? throwError(() => answer) : of(answer);
  }

  public send(request: ContactRequest): Observable<{ status: 'accepted' }> {
    this.sendCalls.push(request);
    const answer = this.sendAnswers.shift() ?? null;

    return answer === null ? of({ status: 'accepted' }) : throwError(() => answer);
  }
}

interface Rendered {
  api: ApiStub;
  root: HTMLElement;
  navigate: jest.SpyInstance;
  detect: () => void;
  destroy: () => void;
  /** Lets the fake clock run `ms` and renders; microtasks of the form run in between. */
  tick: (ms?: number) => Promise<void>;
  type: (name: string, value: string) => void;
  fill: () => void;
  submit: () => Promise<void>;
  errorOf: (name: string) => string | undefined;
}

async function render(
  setup: (api: ApiStub) => void = () => undefined,
  extraFields: ContactFormField[] = [],
  handedOver?: FormToken,
  query: Record<string, string> = {},
  options: ContactFormOptions = {},
  policy: boolean | 'legacy' = false,
): Promise<Rendered> {
  const api = new ApiStub();

  setup(api);
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      { provide: PublicModuleState, useValue: { publicActive: () => of(true) } },
      {
        provide: SiteApi,
        useValue: {
          get: () => of(policy === 'legacy' ? {} : { contact: { requireAcknowledgement: policy } }),
        },
      },
      provideRouter([]),
      { provide: ContactApi, useValue: api },
      { provide: CONTACT_FORM_FIELDS, useValue: extraFields },
      { provide: CONTACT_FORM_OPTIONS, useValue: options },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { queryParamMap: convertToParamMap(query) } },
      },
    ],
  });
  await useLanguage();

  if (handedOver !== undefined) {
    TestBed.inject(TransferState).set(CONTACT_TOKEN_STATE, handedOver);
  }

  const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  const fixture = TestBed.createComponent(ContactForm);
  const root = fixture.nativeElement as HTMLElement;
  const detect = (): void => fixture.detectChanges();
  const tick = async (ms = 0): Promise<void> => {
    await jest.advanceTimersByTimeAsync(ms);
    detect();
  };
  const type = (name: string, value: string): void => {
    const control = native(root, name);

    control.value = value;
    control.dispatchEvent(new Event('input'));
    detect();
  };

  detect();

  return {
    api,
    root,
    navigate,
    detect,
    destroy: () => fixture.destroy(),
    tick,
    type,
    fill: () => {
      for (const [name, value] of Object.entries(VALID)) {
        if (root.querySelector(`input[name="${name}"], textarea[name="${name}"]`))
          type(name, value);
      }

      const consent = root.querySelector<HTMLInputElement>('input[name="consent"]');
      if (consent) {
        consent.checked = true;
        consent.dispatchEvent(new Event('change'));
      }
      detect();
    },
    submit: async () => {
      find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
      await tick();
    },
    errorOf: name =>
      native(root, name).closest('bx-form-field')?.querySelector('.error')?.textContent?.trim(),
  };
}

afterEach(() => jest.useRealTimers());

describe('ContactForm: the server-rendered form', () => {
  it('posts to /contact with a name on every field, the honeypot, the token and the CSRF field', async () => {
    const { root } = await render(() => undefined, [], undefined, {}, {}, true);
    const form = find<HTMLFormElement>(root, 'form');
    const hidden = (name: string): string | null =>
      root.querySelector<HTMLInputElement>(`input[type="hidden"][name="${name}"]`)?.value ?? null;

    expect(form.getAttribute('method')).toBe('post');
    expect(form.getAttribute('action')).toBe('/contact');
    for (const name of ['name', 'email', 'subject', 'message', 'consent']) {
      expect(native(root, name).getAttribute('name')).toBe(name);
    }
    expect(hidden('ts0')).toBe(String(TOKEN.ts0));
    expect(hidden('ts')).toBe(String(TOKEN.ts));
    expect(hidden('nonce')).toBe(TOKEN.nonce);
    expect(hidden('sig')).toBe(TOKEN.sig);
    expect(hidden('locale')).toBe('en');
    expect(hidden(CONTACT_CSRF_FIELD.name)).toBe(CONTACT_CSRF_FIELD.value);
    const hp = find<HTMLInputElement>(root, 'input[name="hp"]');

    expect(hp.getAttribute('tabindex')).toBe('-1');
    expect(hp.getAttribute('autocomplete')).toBe('off');
    expect(hp.getAttribute('aria-hidden')).toBe('true');
    expect(hp.type).toBe('text');
    expect(root.querySelector('.privacy-notice a')?.getAttribute('href')).toBe('/en/privacy');
  });

  it('explains required fields once and opts only this form into spacious controls', async () => {
    const { root, detect } = await render(() => undefined, [], undefined, {}, {}, true);
    await useLanguage('de');
    detect();

    expect(root.querySelectorAll('.required-note')).toHaveLength(1);
    expect(find(root, '.required-note').textContent).toBe('* Pflichtfeld');
    expect(
      Array.from(root.querySelectorAll('.identity input'), control => control.getAttribute('name')),
    ).toEqual(['name', 'email']);
    for (const name of ['name', 'email', 'subject', 'message']) {
      expect(
        native(root, name).closest('bx-input, bx-textarea')?.getAttribute('data-density'),
      ).toBe('comfortable');
      expect(native(root, name).closest('bx-form-field')?.getAttribute('data-density')).toBe(
        'comfortable',
      );
    }
    const consent = native(root, 'consent').closest('label');
    expect(consent?.classList.contains('multiline')).toBe(true);
    expect(consent?.querySelector('.text > .marker')?.textContent).toBe('*');
    expect(
      root.querySelector('.form > bx-form-field:last-of-type input')?.getAttribute('name'),
    ).toBe('consent');
    expect(root.querySelector('bx-button[data-stretch] button[type="submit"]')).not.toBeNull();
  });

  it('links the privacy policy at its address in the language of the page', async () => {
    const { root, detect } = await render();

    await useLanguage('de');
    detect();

    expect(root.querySelector('.privacy-notice a')?.getAttribute('href')).toBe('/de/datenschutz');
  });
});

describe('ContactForm: the token of the page render', () => {
  it('uses the shared challenge collector and submits its proof', async () => {
    const solve = jest.fn().mockResolvedValue('verified-contact-proof');
    TestBed.overrideProvider(FORM_CHALLENGE, { useValue: { solve } });
    const r = await render(api => {
      jest.spyOn(api, 'send').mockImplementation(request => {
        if (request.challenge !== 'verified-contact-proof') throw new Error('Invalid challenge');
        return of({ status: 'accepted' });
      });
    });
    r.fill();
    await r.submit();
    await r.tick(3200);
    expect(solve).toHaveBeenCalledWith('contact', TOKEN);
    expect(r.api.send).toHaveBeenCalledWith(
      expect.objectContaining({ challenge: 'verified-contact-proof' }),
    );
    expect(r.navigate).toHaveBeenCalledWith(['/', 'en', 'contact', 'thanks']);
  });

  it('takes the token the server render handed over and does not ask for one; the 3 seconds count from hydration', async () => {
    const r = await render(() => undefined, [], TOKEN);

    expect(r.api.tokenCalls).toEqual([]);
    expect(TestBed.inject(TransferState).get(CONTACT_TOKEN_STATE, null)).toBeNull();
    expect(r.root.querySelector<HTMLInputElement>('input[name="sig"]')?.value).toBe(TOKEN.sig);
    r.fill();
    await r.submit();
    await r.tick(2999);
    expect(r.api.sendCalls).toHaveLength(0);
    await r.tick(1);
    expect(r.api.sendCalls).toHaveLength(1);
    expect(r.api.tokenCalls).toEqual([]);
  });
});

describe('ContactForm: sending', () => {
  it.each([
    ['a server error', [new ApiError(500)]],
    ['an expired form', [expired(), expired()]],
    ['a rate limit', [new ApiError(429)]],
  ] as const)(
    'restores lost focus to the enabled submit button after %s',
    async (_label, errors) => {
      const r = await render(api => {
        api.sendAnswers = [...errors];
      });
      const button = find<HTMLButtonElement>(r.root, 'button[type="submit"]');

      r.fill();
      button.focus();
      expect(document.activeElement).toBe(button);
      await r.submit();
      expect(button.disabled).toBe(true);
      // jsdom keeps disabled buttons focused; model the browser's focus loss.
      document.body.setAttribute('tabindex', '-1');
      document.body.focus();
      document.body.removeAttribute('tabindex');
      expect(document.activeElement).toBe(document.body);
      await r.tick(3000);

      expect(button.disabled).toBe(false);
      expect(document.activeElement).toBe(button);
      expect(native(r.root, 'message').value).toBe(VALID.message);
      expect(r.navigate).not.toHaveBeenCalled();
    },
  );

  it('keeps focus on a field the visitor moved to while sending fails', async () => {
    const r = await render(api => {
      api.sendAnswers = [new ApiError(500)];
    });

    r.fill();
    find(r.root, 'button[type="submit"]').focus();
    await r.submit();
    native(r.root, 'name').focus();
    await r.tick(3000);

    expect(document.activeElement).toBe(native(r.root, 'name'));
  });

  it('waits out the 3 seconds since the token arrived, then sends the untouched honeypot with the fields and the token, and leads to the thanks page after 202', async () => {
    const r = await render();

    r.fill();
    await r.tick(1000);
    await r.submit();

    expect(r.api.sendCalls).toHaveLength(0);
    const button = find<HTMLButtonElement>(r.root, 'button[type="submit"]');

    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.disabled).toBe(true);
    await r.tick(1900);
    expect(r.api.sendCalls).toHaveLength(0);
    await r.tick(100);
    expect(r.api.sendCalls).toHaveLength(1);
    expect(r.api.sendCalls[0]).toEqual({
      ...VALID,
      locale: 'en',
      hp: '',
      ...TOKEN,
      extra: undefined,
    });
    expect(r.api.tokenCalls).toEqual([undefined]);
    expect(r.navigate).toHaveBeenCalledWith(['/', 'en', 'contact', 'thanks']);
    expect(button.getAttribute('aria-busy')).toBeNull();
    expect(button.disabled).toBe(false);
  });

  it('sends nothing and leads nowhere when the visitor leaves the page during the wait or the request', async () => {
    const r = await render();

    r.fill();
    await r.submit();
    await r.tick(1000);
    r.destroy();
    await r.tick(5000);

    expect(r.api.sendCalls).toHaveLength(0);
    expect(r.navigate).not.toHaveBeenCalled();
  });

  it('does not send when the visitor leaves while an old token is being refreshed', async () => {
    const old: FormToken = { ...TOKEN, ts0: NOW_S - 3601, ts: NOW_S - 3601 };
    const deferred = new Subject<FormToken>();
    const r = await render(api => {
      api.tokenAnswers = [old, deferred];
    });

    r.fill();
    await r.tick(3000);
    await r.submit();
    expect(r.api.tokenCalls).toEqual([undefined, old]);
    r.destroy();
    deferred.next({ ...old, ts: NOW_S, nonce: 'f'.repeat(32) });
    deferred.complete();
    await r.tick(5000);

    expect(r.api.sendCalls).toHaveLength(0);
    expect(r.navigate).not.toHaveBeenCalled();
  });

  it('does not send a second time when the visitor leaves during the token_expired recovery', async () => {
    const deferred = new Subject<FormToken>();
    const r = await render(api => {
      api.tokenAnswers = [TOKEN, deferred];
      api.sendAnswers = [expired(), null];
    });

    r.fill();
    await r.tick(3000);
    await r.submit();
    expect(r.api.sendCalls).toHaveLength(1);
    expect(r.api.tokenCalls).toEqual([undefined, TOKEN]);
    r.destroy();
    deferred.next(SECOND);
    deferred.complete();
    await r.tick(5000);

    expect(r.api.sendCalls).toHaveLength(1);
    expect(r.navigate).not.toHaveBeenCalled();
  });

  it('drops a slow answer that arrives after the visitor left the page', async () => {
    const late = await render();
    const answer: { complete?: () => void } = {};

    late.api.send = (request: ContactRequest) => {
      late.api.sendCalls.push(request);

      return new Observable<{ status: 'accepted' }>(subscriber => {
        answer.complete = () => {
          subscriber.next({ status: 'accepted' });
          subscriber.complete();
        };
      });
    };
    late.fill();
    await late.tick(3000);
    await late.submit();
    expect(late.api.sendCalls).toHaveLength(1);
    late.destroy();
    answer.complete?.();
    await late.tick(10);

    expect(late.navigate).not.toHaveBeenCalled();
  });

  it('sends at once when 3 seconds have passed since the token arrived', async () => {
    const r = await render();

    r.fill();
    await r.tick(3000);
    await r.submit();

    expect(r.api.sendCalls).toHaveLength(1);
  });

  it('ignores a second submit while it is sending', async () => {
    const r = await render();

    r.fill();
    await r.submit();
    await r.submit();
    await r.tick(3000);

    expect(r.api.sendCalls).toHaveLength(1);
  });

  it('refreshes a token older than 60 minutes with the old token values before it sends', async () => {
    const old: FormToken = { ...TOKEN, ts0: NOW_S - 3601, ts: NOW_S - 3601 };
    const fresh: FormToken = { ...old, ts: NOW_S, nonce: 'f'.repeat(32), sig: '0'.repeat(64) };
    const r = await render(api => {
      api.tokenAnswers = [old, fresh];
    });

    r.fill();
    await r.tick(3000);
    await r.submit();

    expect(r.api.tokenCalls).toEqual([undefined, old]);
    expect(r.api.sendCalls).toHaveLength(1);
    expect(r.api.sendCalls[0]).toMatchObject({ ts0: old.ts0, ts: fresh.ts, nonce: fresh.nonce });
  });

  it('fetches a token itself when the page render had none, and waits the full 3 seconds from its arrival', async () => {
    const r = await render(api => {
      api.tokenAnswers = [new ApiError(0), TOKEN];
    });

    expect(r.root.querySelector('input[name="sig"]')).toBeNull();
    r.fill();
    await r.tick(5000);
    await r.submit();
    await r.tick(2999);
    expect(r.api.sendCalls).toHaveLength(0);
    await r.tick(1);
    expect(r.api.sendCalls).toHaveLength(1);
  });

  it('after token_expired fetches a new token with the old one, keeps ts0 and sends exactly once more', async () => {
    const r = await render(api => {
      api.tokenAnswers = [TOKEN, SECOND];
      api.sendAnswers = [expired(), null];
    });

    r.fill();
    await r.tick(3000);
    await r.submit();

    expect(r.api.tokenCalls).toEqual([undefined, TOKEN]);
    expect(r.api.sendCalls).toHaveLength(2);
    expect(r.api.sendCalls[1]).toMatchObject({
      ts0: TOKEN.ts0,
      ts: SECOND.ts,
      nonce: SECOND.nonce,
    });
    expect(r.navigate).toHaveBeenCalledTimes(1);
  });

  it('shows the expired notice after a second token_expired and sends no third time', async () => {
    const r = await render(api => {
      api.tokenAnswers = [TOKEN, SECOND];
      api.sendAnswers = [expired(), expired()];
    });

    r.fill();
    await r.tick(3000);
    await r.submit();

    expect(r.api.sendCalls).toHaveLength(2);
    expect(find(r.root, '[role="alert"]').textContent).toContain('The form has expired');
    expect(r.navigate).not.toHaveBeenCalled();
  });

  it('shows the field errors of a 422 at their fields with the page texts, aria-describedby and the focus on the first', async () => {
    const r = await render(api => {
      api.sendAnswers = [
        new ApiError(422, {
          code: 'validation',
          violations: [
            { field: 'email', code: 'invalid' },
            { field: 'name', code: 'too_long' },
          ],
        }),
      ];
    });

    r.fill();
    await r.tick(3000);
    await r.submit();

    expect(r.errorOf('name')).toBe('Please use at most 100 characters.');
    expect(r.errorOf('email')).toBe('Please enter a valid e-mail address.');
    expect(r.errorOf('message')).toBeUndefined();
    const name = native(r.root, 'name');
    const described = name.getAttribute('aria-describedby') ?? '';

    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(r.root.querySelector(`#${described}`)?.textContent).toContain('at most 100');
    expect(document.activeElement).toBe(name);
    expect(r.navigate).not.toHaveBeenCalled();
    // typing clears the server's verdict for that field
    r.type('name', 'Jo');
    expect(r.errorOf('name')).toBeUndefined();
  });

  it('shows the wait of a 429 with the Retry-After seconds', async () => {
    const r = await render(api => {
      api.sendAnswers = [new ApiError(429, { code: 'rate_limited', retryAfter: 150 })];
    });

    r.fill();
    await r.tick(3000);
    await r.submit();
    await r.tick(50);

    expect(find(r.root, 'bx-rate-limit-notice').textContent).toContain('2 minutes, 30 seconds');
    expect(r.navigate).not.toHaveBeenCalled();
  });

  it('shows a notice after a transport failure and does not send again by itself', async () => {
    const r = await render(api => {
      api.sendAnswers = [new ApiError(0)];
    });

    r.fill();
    await r.tick(3000);
    await r.submit();
    await r.tick(10000);

    const alert = find(r.root, '[role="alert"]');

    expect(alert.textContent).toContain('The message could not be sent');
    // the client cannot know whether the server stored the request, so the text does not claim that
    expect(alert.textContent).toContain('The delivery could not be confirmed');
    expect(alert.textContent).not.toContain('Nothing was sent');
    expect(r.api.sendCalls).toHaveLength(1);
    expect(r.navigate).not.toHaveBeenCalled();
  });
});

describe('ContactForm: own rules', () => {
  it('does not send an empty form: every required field shows its text and the first gets the focus', async () => {
    const r = await render(() => undefined, [], undefined, {}, {}, true);

    await r.tick(3000);
    await r.submit();

    expect(r.api.sendCalls).toHaveLength(0);
    expect(r.errorOf('name')).toBe('Please fill in this field.');
    expect(r.errorOf('email')).toBe('Please fill in this field.');
    expect(r.errorOf('subject')).toBeUndefined();
    expect(r.errorOf('message')).toBe('Please fill in this field.');
    expect(r.errorOf('consent')).toBe('Please acknowledge the privacy notice before sending.');
    expect(document.activeElement).toBe(native(r.root, 'name'));
  });

  it('names the limits in the texts once a field was left', async () => {
    const r = await render();

    r.type('name', 'J');
    r.type('message', 'Too short');
    r.type('email', 'not-an-address');
    for (const name of ['name', 'message', 'email']) {
      native(r.root, name).dispatchEvent(new Event('blur'));
    }

    r.detect();
    expect(r.errorOf('name')).toBe('Please enter at least 2 characters.');
    expect(r.errorOf('message')).toBe('Please enter at least 10 characters.');
    expect(r.errorOf('email')).toBe('Please enter a valid e-mail address.');
  });

  it.each(['too_long', 'trash'] as const)(
    'renders an extra field and shows a safe fallback for %s',
    async code => {
      const r = await render(
        api => {
          api.sendAnswers = [
            new ApiError(422, {
              code: 'validation',
              violations: [{ field: 'extra.company', code }],
            }),
          ];
        },
        [{ name: 'company', labelKey: 'contact.form.subject' }],
      );

      r.fill();
      r.type('extra[company]', 'Acme Ltd');
      await r.tick(3000);
      await r.submit();

      expect(r.api.sendCalls[0]?.extra).toEqual({ company: 'Acme Ltd' });
      expect(r.errorOf('extra[company]')).toBe('Please check this field.');
    },
  );

  describe('project-request fields (R-31-12)', () => {
    const control = (root: HTMLElement, name: string): HTMLElement =>
      find(root, `[name="extra[${name}]"]`);
    const fields: ContactFormField[] = [
      { name: 'phone', labelKey: 'contact.form.subject', type: 'tel', prefill: true },
      {
        name: 'product',
        labelKey: 'contact.form.name',
        type: 'select',
        prefill: true,
        options: [
          { value: 'facades', labelKey: 'contact.form.name' },
          { value: 'roofs', labelKey: 'contact.form.email' },
        ],
      },
      {
        name: 'type',
        labelKey: 'contact.form.email',
        type: 'radio',
        prefill: true,
        options: [
          { value: 'technical', labelKey: 'contact.form.name' },
          { value: 'quote', labelKey: 'contact.form.email' },
        ],
      },
      { name: 'details', labelKey: 'contact.form.message', type: 'textarea' },
    ];

    it('marks only a span-1 field as half a row; the DOM order stays the field order', async () => {
      const { root } = await render(undefined, [
        { name: 'company', labelKey: 'contact.form.name', span: 1 },
        { name: 'phone', labelKey: 'contact.form.subject', type: 'tel', span: 1 },
        { name: 'details', labelKey: 'contact.form.message', type: 'textarea', span: 2 },
        { name: 'other', labelKey: 'contact.form.email' },
      ]);
      const names = (halfOnly: boolean): string[] =>
        Array.from(root.querySelectorAll<HTMLElement>('[name^="extra"]'))
          .filter(
            control => !halfOnly || control.closest('bx-form-field')?.classList.contains('half'),
          )
          .map(control => control.getAttribute('name') ?? '');

      expect(names(true)).toEqual(['extra[company]', 'extra[phone]']);
      expect(names(false)).toEqual([
        'extra[company]',
        'extra[phone]',
        'extra[details]',
        'extra[other]',
      ]);
    });

    it('renders each type as its control with the name extra[<name>] and the option labels', async () => {
      const { root } = await render(undefined, fields);

      expect(control(root, 'phone').getAttribute('type')).toBe('tel');
      expect(control(root, 'product').tagName).toBe('SELECT');
      expect(
        Array.from(root.querySelectorAll('select[name="extra[product]"] option')).map(option =>
          option.textContent?.trim(),
        ),
      ).toEqual(['', 'Name', 'E-mail address']);
      expect(
        Array.from(root.querySelectorAll('input[type="radio"][name="extra[type]"]')).map(
          radio => (radio as HTMLInputElement).value,
        ),
      ).toEqual(['technical', 'quote']);
      expect(control(root, 'details').tagName).toBe('TEXTAREA');
    });

    it('prefills declared fields from valid query values and sends them in extra', async () => {
      const r = await render(undefined, fields, undefined, {
        product: 'facades',
        type: 'technical',
        phone: '+49 221 4710456',
      });

      expect((control(r.root, 'product') as HTMLSelectElement).value).toBe('facades');
      expect(
        r.root.querySelector<HTMLInputElement>('input[name="extra[type]"][value="technical"]')
          ?.checked,
      ).toBe(true);
      expect((control(r.root, 'phone') as HTMLInputElement).value).toBe('+49 221 4710456');

      r.fill();
      await r.tick(3000);
      await r.submit();

      expect(r.api.sendCalls[0]?.extra).toEqual({
        phone: '+49 221 4710456',
        product: 'facades',
        type: 'technical',
      });
    });

    it('ignores an unknown parameter, an invalid value and a field that does not allow prefill, and echoes none of them', async () => {
      const canary = '"><script>alert(1)</script>canary-prefill';
      const r = await render(undefined, fields, undefined, {
        product: canary,
        type: 'surprise',
        phone: canary,
        details: 'not allowed to prefill',
        unknown: canary,
      });

      expect(r.root.innerHTML).not.toContain('canary-prefill');
      expect(r.root.innerHTML).not.toContain('not allowed to prefill');
      expect((control(r.root, 'product') as HTMLSelectElement).value).toBe('');
      expect(r.root.querySelectorAll('input[type="radio"]:checked')).toHaveLength(0);
      expect((control(r.root, 'phone') as HTMLInputElement).value).toBe('');

      r.fill();
      await r.tick(3000);
      await r.submit();

      expect(r.api.sendCalls[0]?.extra).toEqual({});
    });
  });

  it('labels a sent subject for the summary while the form keeps its optional label', async () => {
    const r = await render();
    r.fill();
    expect(native(r.root, 'subject').labels?.[0]?.textContent).toContain('Subject (optional)');
    await r.submit();
    await r.tick(3000);

    expect(TestBed.inject(ContactSentStore).take()?.fields).toContainEqual({
      label: 'contact.summary.subject',
      value: VALID.subject,
    });
  });

  it('hands what was sent to the thanks page in memory only: the filled-in fields with their labels and the time (#481)', async () => {
    const r = await render(
      () => undefined,
      [
        { name: 'company', labelKey: 'contact.form.subject' },
        { name: 'phone', labelKey: 'contact.form.name' },
      ],
    );
    const cookie = document.cookie;

    r.fill();
    r.type('subject', '   ');
    r.type('extra[company]', 'Acme Ltd');
    await r.tick(3000);
    await r.submit();

    expect(r.navigate).toHaveBeenCalledWith(['/', 'en', 'contact', 'thanks']);
    expect(TestBed.inject(ContactSentStore).take()).toEqual({
      // the empty subject and the empty extra field are not part of the record
      fields: [
        { label: 'contact.form.name', value: VALID.name },
        { label: 'contact.form.email', value: VALID.email },
        { label: 'contact.form.message', value: VALID.message },
        { label: 'contact.form.subject', value: 'Acme Ltd' },
      ],
      sentAt: NOW.getTime() + 3000,
    });
    // nothing written anywhere else: not to the URL, not to a storage, not to a cookie
    expect(r.navigate.mock.calls[0]).toHaveLength(1);
    expect(localStorage).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
    expect(document.cookie).toBe(cookie);
  });

  it('hands nothing over after a refusal', async () => {
    const refused = await render(api => {
      api.sendAnswers = [new ApiError(500)];
    });

    refused.fill();
    await refused.tick(3000);
    await refused.submit();

    expect(TestBed.inject(ContactSentStore).take()).toBeNull();
  });

  it('forgets the entries when the way to the thanks page fails', async () => {
    const blocked = await render();

    blocked.navigate.mockResolvedValue(false);
    blocked.fill();
    await blocked.tick(3000);
    await blocked.submit();
    expect(blocked.navigate).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(ContactSentStore).take()).toBeNull();
  });

  it('forgets the entries when the navigation to the thanks page throws', async () => {
    const broken = await render();

    broken.navigate.mockRejectedValue(new Error('chunk failed to load'));
    broken.fill();
    await broken.tick(3000);
    await broken.submit();
    expect(broken.navigate).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(ContactSentStore).take()).toBeNull();
  });
});

describe('ContactForm: presentation options', () => {
  it.each([
    { fieldGap: 'compact', nameEmailRow: 'sm' },
    { fieldGap: 'default', nameEmailRow: 'md' },
    { fieldGap: 'roomy', nameEmailRow: 'lg' },
    { fieldGap: 'compact', nameEmailRow: 'never', density: 'compact' },
  ] as const)(
    'binds spacing and identity layout without changing order or submission for %j',
    async options => {
      const { root, fill, submit, api, tick } = await render(undefined, [], undefined, {}, options);
      const form = find(root, 'form');
      expect(form.getAttribute('data-field-gap')).toBe(options.fieldGap);
      expect(form.getAttribute('data-name-email-row')).toBe(options.nameEmailRow);
      expect(
        Array.from(root.querySelectorAll('.identity input'), control =>
          control.getAttribute('name'),
        ),
      ).toEqual(['name', 'email']);
      expect(form.getAttribute('action')).toBe('/contact');
      fill();
      await tick(3001);
      await submit();
      expect(api.sendCalls).toHaveLength(1);
      expect(api.sendCalls[0]?.name).toBe(VALID.name);
    },
  );

  const choices: ContactFormField[] = (['select', 'radio'] as const).map(type => ({
    name: type,
    labelKey: 'contact.form.subject',
    type,
    options: [{ value: 'quote', labelKey: 'contact.form.subject' }],
  }));

  it('keeps the existing spacious fields without adding surface or choice-density overrides by default', async () => {
    const { root } = await render(undefined, choices);
    expect(root.querySelector('[data-surface], .contact-presentation, .compact')).toBeNull();
    expect(root.querySelector('bx-select')?.getAttribute('data-density')).toBeNull();
    expect(root.querySelector('bx-radio-group')?.getAttribute('data-density')).toBeNull();
    expect(root.querySelector('bx-radio-group')?.getAttribute('data-layout')).toBe('auto');
    expect(
      Array.from(root.querySelectorAll('bx-input, bx-textarea, bx-form-field'), field =>
        field.getAttribute('data-density'),
      ),
    ).toEqual(Array(10).fill('comfortable'));
    expect(native(root, 'message').getAttribute('rows')).toBe('6');
    expect(root.querySelector('.required-note')?.textContent).toBe('* Required field');
    expect(root.querySelector('.attachments')).toBeNull();
  });

  it.each<ContactFormOptions>([
    { surface: 'outlined' },
    { surface: 'filled' },
    { density: 'comfortable' },
    { density: 'compact' },
  ])('opts the contact select into matching input presentation for %j', async options => {
    const { root } = await render(undefined, choices, undefined, {}, options);
    const input = find(root, 'bx-input');
    const select = find(root, 'bx-select');
    expect(select.classList.contains('contact-presentation')).toBe(true);
    for (const attribute of ['data-surface', 'data-density']) {
      expect(select.getAttribute(attribute)).toBe(input.getAttribute(attribute));
    }
    expect(root.querySelector('bx-radio-group')?.getAttribute('data-density')).toBe(
      options.density ?? null,
    );
  });

  it.each(['row', 'column'] as const)(
    'focuses a %s radio choice when its reordered group is the first invalid field',
    async radioLayout => {
      const r = await render(
        api => {
          api.sendAnswers = [
            new ApiError(422, {
              code: 'validation',
              violations: [
                { field: 'name', code: 'invalid' },
                { field: 'extra.type', code: 'required' },
              ],
            }),
          ];
        },
        [
          {
            name: 'type',
            labelKey: 'contact.form.subject',
            type: 'radio',
            initial: 'quote',
            options: [{ value: 'quote', labelKey: 'contact.form.subject' }],
          },
        ],
        undefined,
        {},
        { order: ['extra.type'], radioLayout, density: 'compact' },
      );
      const radio = find<HTMLInputElement>(r.root, 'input[type="radio"]');
      expect(radio.checked).toBe(true);
      expect(radio.closest('bx-radio-group')?.getAttribute('data-layout')).toBe(radioLayout);
      r.fill();
      await r.tick(3000);
      await r.submit();
      expect(document.activeElement).toBe(radio);
      expect(radio.closest('fieldset')?.getAttribute('aria-invalid')).toBe('true');
    },
  );

  it('orders controls, first-error focus and the sent summary, and omits the subject when requested', async () => {
    const r = await render(
      undefined,
      [{ name: 'company', labelKey: 'contact.form.subject' }],
      undefined,
      {},
      {
        order: ['email', 'extra.company'],
        subject: false,
        density: 'compact',
        surface: 'outlined',
      },
    );
    expect(r.root.querySelector('[name="subject"]')).toBeNull();
    expect(
      Array.from(r.root.querySelectorAll('input:not([type="hidden"]):not(.hp), textarea')).map(
        control => control.getAttribute('name'),
      ),
    ).toEqual(['email', 'extra[company]', 'name', 'message']);
    const email = native(r.root, 'email');
    expect(email.closest('bx-input')?.getAttribute('data-density')).toBe('compact');
    expect(email.closest('bx-input')?.getAttribute('data-surface')).toBe('outlined');
    expect(native(r.root, 'message').getAttribute('rows')).toBe('5');
    await r.submit();
    expect(document.activeElement).toBe(email);
    r.fill();
    r.type('extra[company]', 'Acme Ltd');
    await r.tick(3000);
    await r.submit();
    expect(r.api.sendCalls[0]?.subject).toBeUndefined();
    expect(TestBed.inject(ContactSentStore).take()?.fields).toEqual([
      { label: 'contact.form.email', value: VALID.email },
      { label: 'contact.form.subject', value: 'Acme Ltd' },
      { label: 'contact.form.name', value: VALID.name },
      { label: 'contact.form.message', value: VALID.message },
    ]);
  });
});

describe('ContactForm: acknowledgement policy', () => {
  it('keeps native acknowledgement validation in the server HTML for no-script visitors', async () => {
    TestBed.overrideProvider(PLATFORM_ID, { useValue: 'server' });
    const r = await render(() => undefined, [], undefined, {}, {}, true);
    r.fill();
    const checkbox = native(r.root, 'consent');
    const form = find<HTMLFormElement>(r.root, 'form');
    expect(form.noValidate).toBe(false);
    checkbox.checked = false;
    expect(form.checkValidity()).toBe(false);
    expect(checkbox.validity.valueMissing).toBe(true);
    checkbox.checked = true;
    expect(form.checkValidity()).toBe(true);
  });

  it('shows a described notice and keyboard reachable privacy link before sending without a checkbox or wire acknowledgement by default', async () => {
    const r = await render();
    const notice = find(r.root, '.privacy-notice');
    const form = find(r.root, 'form');
    expect(form.getAttribute('aria-describedby')).toBe(notice.id);
    expect(notice.textContent).toContain('Your details are used to answer your request. Details:');
    expect(find(notice, 'a').getAttribute('href')).toBe('/en/privacy');
    expect(find(notice, 'a').getAttribute('tabindex')).toBeNull();
    expect(
      notice.compareDocumentPosition(find(r.root, '.actions')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(r.root.querySelector('input[name="consent"]')).toBeNull();
    r.fill();
    await r.submit();
    await r.tick(3000);
    expect(r.api.sendCalls).toHaveLength(1);
    expect(r.api.sendCalls[0]).not.toHaveProperty('consent');
    expect(
      TestBed.inject(ContactSentStore)
        .take()
        ?.fields.map(field => field.label),
    ).not.toContain('contact.form.consent');
  });

  it.each([true, 'legacy'] as const)(
    'requires an unchecked acknowledgement for enabled policy %s, including older servers',
    async policy => {
      const r = await render(() => undefined, [], undefined, {}, {}, policy);
      r.fill();
      const checkbox = native(r.root, 'consent');
      expect(checkbox.required).toBe(true);
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event('change'));
      r.detect();
      await r.submit();
      await r.tick(3000);
      expect(r.api.sendCalls).toHaveLength(0);
      expect(r.errorOf('consent')).toBe('Please acknowledge the privacy notice before sending.');
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event('change'));
      r.detect();
      await r.submit();
      expect(r.api.sendCalls).toHaveLength(1);
      expect(r.api.sendCalls[0]?.consent).toBe(true);
    },
  );

  it('waits for policy before rendering and stays closed when it fails', async () => {
    const policy = new Subject<never>();
    TestBed.overrideProvider(SiteApi, { useValue: { get: () => policy } });
    const r = await render();
    expect(r.root.querySelector('form')).toBeNull();
    expect(r.api.tokenCalls).toEqual([]);
    policy.error(new ApiError(503));
    r.detect();
    expect(r.root.querySelector('form')).toBeNull();
    expect(r.api.tokenCalls).toEqual([]);
  });
});
