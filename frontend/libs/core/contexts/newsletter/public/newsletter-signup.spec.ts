import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ApiError, type FormToken, SiteApi } from '@basic/api';
import {
  NewsletterApi,
  type NewsletterSubscription,
  type PublicNewsletterList,
} from '@basic/contexts/newsletter/api';
import { SUPPORTED_LOCALES, type Locale } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';
import { type Observable, of, Subject, throwError } from 'rxjs';

import { find } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';

import { NewsletterSignup } from './newsletter-signup';

const TOKEN: FormToken = { ts0: 100, ts: 100, nonce: 'a'.repeat(32), sig: 'b'.repeat(64) };
const PUBLIC_LISTS: PublicNewsletterList[] = [
  { id: 'l1', key: 'news', names: { en: 'News' } },
  { id: 'l2', key: 'events', names: { en: 'Events' } },
];

class ApiStub {
  public readonly sent: NewsletterSubscription[] = [];
  public answer: ApiError | null = null;
  public lists: PublicNewsletterList[] = [];

  public token(): Observable<FormToken> {
    return of(TOKEN);
  }

  public publicLists(): Observable<{ available: boolean; lists: PublicNewsletterList[] }> {
    return of({ available: true, lists: this.lists });
  }

  public subscribe(request: NewsletterSubscription): Observable<unknown> {
    this.sent.push(request);

    return this.answer === null ? of({ status: 'accepted' }) : throwError(() => this.answer);
  }
}

async function render(
  lang: 'en' | 'de' = 'en',
  lists: PublicNewsletterList[] = [],
): Promise<{
  api: ApiStub;
  root: HTMLElement;
  tick: (ms: number) => Promise<void>;
  submit: (wait?: number) => Promise<void>;
}> {
  const api = new ApiStub();
  api.lists = lists;

  TestBed.configureTestingModule({
    providers: [
      { provide: SiteApi, useValue: { get: () => of({ modules: ['newsletter'] }) } },
      provideCoreTexts(),
      provideRouter([]),
      { provide: NewsletterApi, useValue: api },
    ],
  });
  await useLanguage(lang);
  jest.useFakeTimers();
  const fixture = TestBed.createComponent(NewsletterSignup);
  const root = fixture.nativeElement as HTMLElement;
  const tick = async (ms: number): Promise<void> => {
    await jest.advanceTimersByTimeAsync(ms);
    fixture.detectChanges();
  };

  fixture.detectChanges();
  await tick(0);

  const email = find<HTMLInputElement>(root, 'input[name="email"]');
  const consent = find<HTMLInputElement>(root, 'input[name="consent"]');

  email.value = ' Ada@Example.org ';
  email.dispatchEvent(new Event('input'));
  consent.checked = true;
  consent.dispatchEvent(new Event('change'));
  fixture.detectChanges();

  return {
    api,
    root,
    tick,
    submit: async (wait = 3200) => {
      find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
      await tick(wait);
    },
  };
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('NewsletterSignup', () => {
  it('keeps entries made while its first token is pending after activation', async () => {
    const pending = new Subject<FormToken>();
    jest.spyOn(ApiStub.prototype, 'token').mockReturnValue(pending);
    const r = await render();
    const name = find<HTMLInputElement>(r.root, 'input[name="name"]');
    name.value = 'Early Visitor';
    name.dispatchEvent(new Event('input'));
    pending.next(TOKEN);
    pending.complete();
    await r.submit();
    expect(r.api.sent).toEqual([
      expect.objectContaining({ email: 'Ada@Example.org', name: 'Early Visitor', consent: true }),
    ]);
  });

  it('reads the offer immediately but requests a token only near the viewport, then disconnects', async () => {
    let intersect: IntersectionObserverCallback = () => undefined;
    const disconnect = jest.fn();
    const observe = jest.fn();
    const original = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = jest.fn((callback: IntersectionObserverCallback) => {
      intersect = callback;
      return { observe, disconnect };
    }) as unknown as typeof IntersectionObserver;
    try {
      const token = jest.spyOn(ApiStub.prototype, 'token');
      const lists = jest.spyOn(ApiStub.prototype, 'publicLists');
      const r = await render();
      expect(observe).toHaveBeenCalledWith(r.root);
      expect(token).not.toHaveBeenCalled();
      expect(lists).toHaveBeenCalledTimes(1);
      intersect(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
      expect(token).toHaveBeenCalledTimes(1);
      expect(lists).toHaveBeenCalledTimes(1);
      expect(disconnect).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.IntersectionObserver = original;
      jest.restoreAllMocks();
    }
  });

  it('posts the address, the shown consent text, the empty honeypot and the token once the form is 3 seconds old, then shows the neutral notice', async () => {
    const r = await render();
    const name = find<HTMLInputElement>(r.root, 'input[name="name"]');
    name.dispatchEvent(new Event('blur'));
    await r.tick(0);
    expect(name.required).toBe(false);
    expect(name.getAttribute('aria-invalid')).toBeNull();

    await r.submit(1000);
    expect(r.api.sent).toHaveLength(0);
    await jest.advanceTimersByTimeAsync(2300);

    expect(r.api.sent).toEqual([
      {
        email: 'Ada@Example.org',
        name: '',
        consent: true,
        consentText:
          'I would like to receive the newsletter by e-mail. I can unsubscribe at any time with one click. My e-mail address and, if provided, my name are stored for this purpose. Privacy policy',
        locale: 'en',
        hp: '',
        ...TOKEN,
      },
    ]);
    expect(find(r.root, 'bx-alert').textContent).toContain('Check your mail');
    expect(r.root.querySelector('form')).toBeNull();
    expect(r.root.ownerDocument.activeElement).toBe(find(r.root, 'bx-alert'));
  });

  it('edits and posts the optional name separately from the exact displayed consent and privacy copy', async () => {
    const r = await render();
    const name = find<HTMLInputElement>(r.root, 'input[name="name"]');
    expect(name.autocomplete).toBe('name');
    expect(name.getAttribute('maxlength')).toBeNull();
    expect(name.labels?.[0]?.textContent?.trim()).toBe('Name (optional)');
    name.value = '  <b>Ada Canary</b>  ';
    name.dispatchEvent(new Event('input'));
    const copy = find(r.root, 'bx-checkbox[name="consent"] .text').cloneNode(true) as HTMLElement;
    copy.querySelector('.marker')?.remove();
    const shown = copy.textContent?.replace(/\s+/g, ' ').trim();
    await r.submit();
    expect(r.api.sent[0]?.name).toBe('<b>Ada Canary</b>');
    expect(r.api.sent[0]?.consentText).toBe(shown);
    expect(r.api.sent[0]?.consentText).not.toContain('Ada Canary');
    expect(r.root.querySelector('b')).toBeNull();
  });

  it.each([
    'é'.repeat(121),
    'e\u0301'.repeat(121),
    '𐐀'.repeat(121),
    'Ada\t',
    'Ada\0',
    'Ada\u2028',
    '\u200c=x',
    'Ada\u200d',
    'Ada\u0378',
    '=+@',
  ])('rejects invalid name %j through form logic and focuses its text error', async value => {
    const r = await render();
    const name = find<HTMLInputElement>(r.root, 'input[name="name"]');
    name.value = value;
    name.dispatchEvent(new Event('input'));
    await r.submit();
    expect(r.api.sent).toHaveLength(0);
    expect(r.root.ownerDocument.activeElement).toBe(name);
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(find(r.root, '.error').textContent).toContain('at most 120 characters');
    expect(find(r.root, '.error').textContent).not.toContain(value);
  });

  it.each([' ', 'é'.repeat(120), 'e\u0301'.repeat(120), 'می\u200cنا', 'क्\u200dष', '𐐀'.repeat(120)])(
    'accepts blank or bounded Unicode name %j with NFC code-point validation',
    async value => {
      const r = await render();
      const name = find<HTMLInputElement>(r.root, 'input[name="name"]');
      name.value = value;
      name.dispatchEvent(new Event('input'));
      await r.submit();
      expect(r.api.sent[0]?.name).toBe(value.trim());
      expect(r.root.querySelector('form')).toBeNull();
    },
  );

  it('keeps the name and honeypot through one expired-token refresh and the neutral success', async () => {
    const r = await render();
    const refreshed = { ...TOKEN, ts: 200, sig: 'c'.repeat(64) };
    const refresh = jest.spyOn(r.api, 'token').mockReturnValue(of(refreshed));
    jest.spyOn(r.api, 'subscribe').mockImplementationOnce(request => {
      r.api.sent.push(request);
      return throwError(() => new ApiError(422, { code: 'token_expired' }));
    });
    for (const [field, value] of [
      ['name', 'Ada'],
      ['hp', 'bot-canary'],
    ] as const) {
      const input = find<HTMLInputElement>(r.root, `input[name="${field}"]`);
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    await r.submit();
    expect(refresh).toHaveBeenCalledWith(TOKEN);
    expect(r.api.sent).toHaveLength(2);
    expect(r.api.sent[0]).toMatchObject({ name: 'Ada', hp: 'bot-canary', ...TOKEN });
    expect(r.api.sent[1]).toEqual({ ...r.api.sent[0], ...refreshed });
    await r.tick(16);
    expect(find(r.root, 'bx-alert').textContent).toContain('Check your mail');
  });

  it('shows a fixed text error for a server name violation and retains the entered value', async () => {
    const r = await render();
    const name = find<HTMLInputElement>(r.root, 'input[name="name"]');
    name.value = '<b>Ada</b>';
    name.dispatchEvent(new Event('input'));
    r.api.answer = new ApiError(422, { violations: [{ field: 'name', code: 'invalid' }] });
    await r.submit();
    expect(name.value).toBe('<b>Ada</b>');
    expect(r.root.ownerDocument.activeElement).toBe(name);
    expect(find(r.root, '.error').textContent).toContain('at most 120 characters');
    expect(r.root.querySelector('b')).toBeNull();
    name.value = '';
    name.dispatchEvent(new Event('input'));
    r.api.answer = null;
    await r.submit(16);
    expect(r.api.sent[1]?.name).toBe('');
    expect(r.root.querySelector('form')).toBeNull();
  });

  it('hides the topic picker for one public list and sends that list with the sign-up', async () => {
    const r = await render('en', PUBLIC_LISTS.slice(0, 1));

    expect(r.root.querySelector('fieldset')).toBeNull();
    expect(r.root.querySelector('legend')).toBeNull();
    expect(r.root.querySelector('input[name="list-news"]')).toBeNull();
    await r.submit();

    expect(r.api.sent[0]?.lists).toEqual(['l1']);
  });

  it.each(['response', 'error', 'unavailable'] as const)(
    'blocks and announces submission while the shared offer is pending, then handles %s',
    async outcome => {
      const response = new Subject<{ available: boolean; lists: PublicNewsletterList[] }>();
      const lists = jest.spyOn(ApiStub.prototype, 'publicLists').mockReturnValue(response);
      const token = jest.spyOn(ApiStub.prototype, 'token');
      const r = await render();
      const button = find<HTMLButtonElement>(r.root, 'button[type="submit"]');
      const form = find(r.root, 'form');

      expect(token).not.toHaveBeenCalled();
      expect(button.disabled).toBe(true);
      // the button announces and shows the wait itself, so the form does not grow a row while the lists load
      expect(find(r.root, 'bx-button button').getAttribute('aria-busy')).toBe('true');
      expect(r.root.querySelector('.loading')).toBeNull();
      // A submit event (including Enter or a programmatic submit) must obey the same guard as the button.
      await r.submit();
      expect(r.api.sent).toHaveLength(0);

      if (outcome === 'error') response.error(new ApiError(500));
      else {
        response.next({
          available: outcome === 'response',
          lists: outcome === 'response' ? PUBLIC_LISTS.slice(0, 1) : [],
        });
        response.complete();
      }
      await r.tick(0);
      expect(lists).toHaveBeenCalledTimes(1);
      expect(r.root.querySelector('bx-spinner')).toBeNull();
      if (outcome === 'response') {
        expect(button.disabled).toBe(false);
        expect(token).toHaveBeenCalledTimes(1);
        await r.submit();
        expect(r.api.sent).toHaveLength(1);
        expect(r.api.sent[0]?.lists).toEqual(['l1']);
      } else {
        expect(r.root.children).toHaveLength(0);
        expect(token).not.toHaveBeenCalled();
        form.dispatchEvent(new Event('submit', { cancelable: true }));
        await r.tick(3200);
        expect(r.api.sent).toHaveLength(0);
      }
    },
  );

  it('shows two public lists unticked and omits lists when neither is selected', async () => {
    const r = await render('en', PUBLIC_LISTS);

    const picker = find(r.root, 'fieldset.lists');
    expect(find(picker, 'legend').textContent).toContain('Topics');
    expect(Array.from(picker.querySelectorAll('input'), input => input.checked)).toEqual([
      false,
      false,
    ]);
    await r.submit();

    expect(r.api.sent[0]).not.toHaveProperty('lists');
  });

  it('offers the public lists and sends the ticked ones with the sign-up', async () => {
    const r = await render('en', PUBLIC_LISTS);

    find<HTMLInputElement>(r.root, 'input[name="list-news"]').click();
    await r.submit();

    expect(r.api.sent[0]?.lists).toEqual(['l1']);
  });

  it('sends nothing for an invalid address or an unticked box and keeps the form', async () => {
    const r = await render();

    find<HTMLInputElement>(r.root, 'input[name="email"]').value = 'not an address';
    find<HTMLInputElement>(r.root, 'input[name="email"]').dispatchEvent(new Event('input'));
    await r.submit();

    expect(r.api.sent).toHaveLength(0);
    expect(r.root.ownerDocument.activeElement).toBe(find(r.root, 'input[name="email"]'));
    const email = find<HTMLInputElement>(r.root, 'input[name="email"]');
    email.value = 'ada@example.org';
    email.dispatchEvent(new Event('input'));
    find<HTMLInputElement>(r.root, 'input[name="consent"]').click();
    await r.submit();
    expect(r.root.ownerDocument.activeElement).toBe(find(r.root, 'input[name="consent"]'));
    expect(find(r.root, 'form').getAttribute('aria-busy')).toBeNull();
  });

  it('shows the wait of a rate limit instead of the notice', async () => {
    const r = await render('de');

    r.api.answer = new ApiError(429, { code: 'rate_limited', retryAfter: 120 });
    await r.submit();

    expect(r.api.sent).toHaveLength(1);
    expect(r.root.querySelector('bx-rate-limit-notice')).not.toBeNull();
    expect(r.root.textContent).not.toContain('Postfach');
  });
});

describe('NewsletterSignup placeholder', () => {
  // the server render, and the browser until it takes over: the shape of the form, so nothing below it moves (#1537)
  async function placeholder(listCount: number, lang: Locale = 'en'): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      providers: [
        { provide: SiteApi, useValue: { get: () => of({ modules: ['newsletter'] }) } },
        provideCoreTexts(),
        provideRouter([]),
        { provide: NewsletterApi, useValue: new ApiStub() },
      ],
    });
    await useLanguage(lang);
    const fixture = TestBed.createComponent(NewsletterSignup);

    fixture.componentRef.setInput('listCount', listCount);
    fixture.componentRef.changeDetectorRef.detectChanges();

    return fixture.nativeElement as HTMLElement;
  }

  it('mirrors label and field, consent and button, and no topic picker for one list', async () => {
    const root = await placeholder(1);

    expect(root.querySelector('form')).toBeNull();
    expect(root.querySelectorAll('.placeholder > .ph-field bx-skeleton')).toHaveLength(2);
    expect(root.querySelectorAll('.placeholder > .ph-consent')).toHaveLength(1);
    expect(root.querySelector('.ph-lists')).toBeNull();
    expect(root.querySelectorAll('.placeholder > bx-skeleton[data-height="action"]')).toHaveLength(
      1,
    );
  });

  it('reserves one row per list for the topic picker from two lists on', async () => {
    const root = await placeholder(3);

    expect(root.querySelectorAll('.ph-lists bx-skeleton[data-height="action"]')).toHaveLength(3);
  });

  it.each(SUPPORTED_LOCALES)(
    'reserves the real name field, hint and consent markup in %s without exposing a control',
    async lang => {
      const root = await placeholder(1, lang);
      const consent = find(root, '.ph-consent');
      const texts = TestBed.inject(TranslocoService);

      const name = find(root, '.ph-name');
      expect(name.getAttribute('aria-hidden')).toBe('true');
      expect(name.hasAttribute('inert')).toBe(true);
      expect(find<HTMLInputElement>(name, 'input').disabled).toBe(true);
      expect(find(name, '.label').textContent?.trim()).toBe(
        texts.translate('newsletter.signup.name'),
      );
      expect(find(name, '.hint').textContent).toBe(texts.translate('newsletter.signup.nameHint'));
      expect(find(name, '.hint').textContent).toContain('120');
      expect(name.querySelectorAll('bx-skeleton[data-height="control"]')).toHaveLength(1);
      expect(consent.getAttribute('aria-hidden')).toBe('true');
      expect(consent.hasAttribute('inert')).toBe(true);
      expect(
        find(consent, '.ph-consent-copy bx-checkbox .row').classList.contains('multiline'),
      ).toBe(true);
      expect(find<HTMLInputElement>(consent, 'input').required).toBe(true);
      expect(consent.textContent).toContain(texts.translate('newsletter.signup.consent'));
      expect(find(consent, 'a.link').textContent).toBe(
        texts.translate('newsletter.signup.privacy'),
      );
      expect(find(consent, '.marker').textContent?.trim()).toBe('*');
    },
  );

  it.each(['en', 'de'] as const)('keeps the two topic rows through hydration in %s', async lang => {
    const response = new Subject<{ available: boolean; lists: PublicNewsletterList[] }>();
    jest.spyOn(ApiStub.prototype, 'publicLists').mockReturnValue(response);
    TestBed.configureTestingModule({
      providers: [
        { provide: SiteApi, useValue: { get: () => of({ modules: ['newsletter'] }) } },
        provideCoreTexts(),
        provideRouter([]),
        { provide: NewsletterApi, useValue: new ApiStub() },
      ],
    });
    await useLanguage(lang);
    const fixture = TestBed.createComponent(NewsletterSignup);
    const root = fixture.nativeElement as HTMLElement;

    fixture.componentRef.setInput('listCount', 2);
    // The SSR placeholder, the hydrated form awaiting its offer, then the loaded two-list form.
    fixture.componentRef.changeDetectorRef.detectChanges();
    expect(root.querySelector('form')).toBeNull();
    expect(
      root.querySelectorAll('.placeholder .ph-lists bx-skeleton[data-height="action"]'),
    ).toHaveLength(2);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(root.querySelector('form')).not.toBeNull();
    expect(root.querySelector('fieldset')).toBeNull();
    expect(root.querySelectorAll('.ph-lists bx-skeleton[data-height="action"]')).toHaveLength(2);

    response.next({ available: true, lists: PUBLIC_LISTS });
    response.complete();
    fixture.detectChanges();

    expect(root.querySelector('.ph-lists')).toBeNull();
    expect(root.querySelectorAll('fieldset bx-checkbox')).toHaveLength(2);
    expect(root.querySelector('legend')?.textContent?.trim()).toBe(
      TestBed.inject(TranslocoService).translate('newsletter.signup.lists'),
    );
  });
});
