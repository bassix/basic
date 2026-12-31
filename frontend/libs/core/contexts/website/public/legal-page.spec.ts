import { provideHttpClient, withFetch } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { makeStateKey, PLATFORM_ID, RESPONSE_INIT, TransferState } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  type LegalContent,
  maskContact,
  type OperatorDeveloper,
  type SitePublic,
} from '@basic/api';
import { TranslocoService } from '@jsverse/transloco';

import { find, frame } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';

import { LegalPage } from './legal-page';

const PAGE = {
  slug: 'privacy',
  locale: 'en',
  title: 'Privacy policy',
  bodyHtml:
    '<h2>Data</h2><p>We store little.</p><p><span class="bx-contact" data-kind="email"></span></p>',
  updatedAt: '2026-10-25T22:30:00Z',
};
const SITE = { siteName: 'Basic Demo', legal: { templateNotice: true } };
const FAILURE = makeStateKey<number>('legal-page-failure');
const SITE_UNAVAILABLE = makeStateKey<boolean>('legal-page-site-unavailable');
const PAGE_STATE = makeStateKey<LegalContent | null>('bx-legal-en-privacy');
const SITE_STATE = makeStateKey<SitePublic | null>('bx-site-public');

interface Rendered {
  harness: RouterTestingHarness;
  http: HttpTestingController;
  response: { status?: number; headers: Headers };
  root: HTMLElement;
}

async function render(platform: 'server' | 'browser', slug = 'privacy'): Promise<Rendered> {
  const response = { status: undefined, headers: new Headers() } as {
    status?: number;
    headers: Headers;
  };

  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideHttpClient(withFetch()),
      provideHttpClientTesting(),
      provideRouter([{ path: ':lang/' + slug, component: LegalPage, data: { slug } }]),
      { provide: PLATFORM_ID, useValue: platform },
      { provide: RESPONSE_INIT, useValue: response },
    ],
  });
  await useLanguage();

  return {
    harness: await RouterTestingHarness.create(),
    http: TestBed.inject(HttpTestingController),
    response,
    root: document.createElement('div'),
  };
}

const request = (http: HttpTestingController, locale = 'en'): TestRequest =>
  http.expectOne(`/api/legal/${locale}/privacy`);

// the request of an earlier attempt that was cancelled (a failing page, a language change) stays in the list
const site = (http: HttpTestingController): TestRequest => {
  const pending = http.match('/api/site').filter(answered => !answered.cancelled);

  expect(pending).toHaveLength(1);

  return pending[0] ?? http.expectOne('/api/site');
};

async function open(rendered: Rendered, url = '/en/privacy'): Promise<HTMLElement> {
  await rendered.harness.navigateByUrl(url);

  return rendered.harness.routeNativeElement ?? rendered.root;
}

describe('LegalPage', () => {
  it('asks for the page of the route slug in the active language, through the transfer cache', async () => {
    const rendered = await render('browser');

    await open(rendered);
    const answered = request(rendered.http);

    expect(answered.request.method).toBe('GET');
    expect(answered.request.transferCache).toBe(true);
    answered.flush(PAGE);
    const asked = site(rendered.http);

    expect(asked.request.method).toBe('GET');
    expect(asked.request.transferCache).toBe(true);
    asked.flush(SITE);
  });

  it('shows a loading placeholder, then title, date and text in the legal layout', async () => {
    const rendered = await render('browser');
    TestBed.inject(Title).setTitle('Independent metadata title');
    const root = await open(rendered);

    expect(root.querySelector('bx-skeleton')).not.toBeNull();
    request(rendered.http).flush(PAGE);
    site(rendered.http).flush(SITE);
    await settle(rendered.harness.fixture);

    expect(root.querySelector('bx-skeleton')).toBeNull();
    expect(find(root, 'bx-legal-layout h1').textContent).toBe('Privacy policy');
    expect(find(root, 'time').getAttribute('datetime')).toBe('2026-10-25T22:30:00Z');
    expect(find(root, 'bx-rich-text h2').textContent).toBe('Data');
    expect(find(root, 'bx-rich-text bx-contact-link').getAttribute('data-kind')).toBe('email');
    // The page heading must not replace the route's independent SEO title.
    expect(TestBed.inject(Title).getTitle()).toBe('Independent metadata title');
  });

  it('renders the section index from the text, on the server too, with the ids on the headings', async () => {
    const rendered = await render('server');
    const root = await open(rendered);

    request(rendered.http).flush(PAGE);
    site(rendered.http).flush(SITE);
    await settle(rendered.harness.fixture);

    expect(
      Array.from(root.querySelectorAll('nav.aside a'), link => [
        link.textContent.trim(),
        link.getAttribute('href'),
      ]),
    ).toEqual([['Data', '/en/privacy#section-1']]);
    expect(find(root, 'bx-rich-text h2').id).toBe('section-1');
  });

  it('answers a server render of an existing page with the status it has (no 404)', async () => {
    const rendered = await render('server');

    await open(rendered);
    request(rendered.http).flush(PAGE);
    site(rendered.http).flush(SITE);

    expect(rendered.response.status).toBeUndefined();
    expect(TestBed.inject(TransferState).get(FAILURE, null)).toBeNull();
  });

  it('hands the no-store public DTO to the first browser render once, with the same text, index and notice', async () => {
    const server = await render('server');
    const serverRoot = await open(server);

    request(server.http).flush(PAGE, { headers: { 'Cache-Control': 'no-store, private' } });
    site(server.http).flush({ ...SITE, legal: { templateNotice: false } });
    await settle(server.harness.fixture);
    const snapshot = JSON.parse(TestBed.inject(TransferState).toJson()) as Record<string, unknown>;
    const headings = find(serverRoot, 'nav.aside').textContent;
    expect(snapshot['bx-legal-en-privacy']).toEqual(PAGE);
    // The public DTO keeps contact placeholders, never decoded contact values.
    expect(snapshot['bx-legal-en-privacy']).toHaveProperty('bodyHtml', PAGE.bodyHtml);
    TestBed.resetTestingModule();

    const browser = await render('browser');
    const transfer = TestBed.inject(TransferState);
    transfer.set(PAGE_STATE, snapshot['bx-legal-en-privacy'] as LegalContent);
    transfer.set(SITE_STATE, snapshot['bx-site-public'] as SitePublic);
    const root = await open(browser);

    browser.http.expectNone(
      request => request.url.startsWith('/api/legal/') || request.url === '/api/site',
    );
    expect(root.querySelector('bx-skeleton')).toBeNull();
    expect(find(root, 'h1').textContent).toBe(PAGE.title);
    expect(find(root, 'bx-rich-text h2').textContent).toBe('Data');
    expect(find(root, 'nav.aside').textContent).toBe(headings);
    expect(root.querySelector('bx-legal-layout bx-alert')).toBeNull();
    expect(transfer.hasKey(PAGE_STATE)).toBe(false);
    // HttpTestingController has no HTTP transfer cache for the contact component's operator request.
    browser.http.expectOne('/api/operator').flush({ legalName: 'Operator', contacts: {} });

    // Another language and a return to the original language both ask normally: the snapshot is single-use.
    await useLanguage('de');
    request(browser.http, 'de').flush({ ...PAGE, locale: 'de' });
    await useLanguage('en');
    request(browser.http).flush(PAGE);
    await settle(browser.harness.fixture);
    expect(find(root, 'h1').textContent).toBe(PAGE.title);
    browser.http.verify();
  });

  it('does not use another slug or language snapshot and requests normally on retry', async () => {
    const rendered = await render('browser');
    const transfer = TestBed.inject(TransferState);
    const otherLocale = makeStateKey<LegalContent | null>('bx-legal-de-privacy');
    const otherSlug = makeStateKey<LegalContent | null>('bx-legal-en-legal-notice');
    transfer.set(otherLocale, { ...PAGE, locale: 'de' });
    transfer.set(otherSlug, { ...PAGE, slug: 'legal-notice' });
    const root = await open(rendered);

    request(rendered.http).flush({}, { status: 500, statusText: 'Server Error' });
    await settle(rendered.harness.fixture);
    find<HTMLButtonElement>(root, 'bx-error-state button').click();
    request(rendered.http).flush(PAGE);
    site(rendered.http).flush(SITE);
    await settle(rendered.harness.fixture);

    expect(find(root, 'h1').textContent).toBe(PAGE.title);
    expect(transfer.hasKey(otherLocale)).toBe(true);
    expect(transfer.hasKey(otherSlug)).toBe(true);
  });

  it('shows the not-found page for a 404 and sets status 404 on the server response', async () => {
    const rendered = await render('server');
    const root = await open(rendered);

    request(rendered.http).flush({ code: 'not_found' }, { status: 404, statusText: 'Not Found' });
    await settle(rendered.harness.fixture);

    expect(find(root, 'bx-not-found-page h1').textContent).toBe('Page not found');
    expect(root.querySelector('bx-legal-layout, bx-rich-text')).toBeNull();
    expect(rendered.response.status).toBe(404);
    expect(TestBed.inject(TransferState).get(FAILURE, null)).toBe(404);
  });

  it('does not touch a response in the browser', async () => {
    const rendered = await render('browser');
    const root = await open(rendered);

    request(rendered.http).flush({}, { status: 404, statusText: 'Not Found' });
    await settle(rendered.harness.fixture);

    expect(find(root, 'bx-not-found-page h1').textContent).toBe('Page not found');
    expect(rendered.response.status).toBeUndefined();
  });

  it('starts the browser in the state the server answered, without asking again', async () => {
    const rendered = await render('browser');

    TestBed.inject(TransferState).set(FAILURE, 404);
    TestBed.inject(TransferState).set(SITE_STATE, {
      ...SITE,
      modules: [],
      defaultLocale: 'en',
      locales: ['en'],
      theme: {
        seeds: {
          primary: null,
          secondary: null,
          tertiary: null,
        },
        fontPreset: null,
      },
    });
    const root = await open(rendered);

    await settle(rendered.harness.fixture);

    expect(find(root, 'bx-not-found-page h1').textContent).toBe('Page not found');
    rendered.http.expectNone(() => true);
    expect(TestBed.inject(TransferState).get(FAILURE, null)).toBeNull();
  });

  it('shows an error with a retry hint for any other failure and loads again on retry', async () => {
    const rendered = await render('server');
    const root = await open(rendered);

    request(rendered.http).flush({}, { status: 500, statusText: 'Server Error' });
    await settle(rendered.harness.fixture);

    expect(find(root, 'bx-error-state [role=heading]').textContent).toBe(
      'The page could not be loaded',
    );
    expect(find(root, 'bx-error-state').textContent).toContain('try again in a moment');
    // a temporary failure is never a cacheable 200 (issue 1133)
    expect(rendered.response.status).toBe(503);
    expect(rendered.response.headers.get('Retry-After')).toBe('5');
    expect(rendered.response.headers.get('Cache-Control')).toBe('no-store');

    find<HTMLButtonElement>(root, 'bx-error-state button').click();
    await settle(rendered.harness.fixture);
    request(rendered.http).flush(PAGE);
    site(rendered.http).flush(SITE);
    await settle(rendered.harness.fixture);

    expect(root.querySelector('bx-error-state')).toBeNull();
    expect(find(root, 'h1').textContent).toBe('Privacy policy');
  });

  it('loads the page again in the new language when the language changes', async () => {
    const rendered = await render('browser');
    const root = await open(rendered);

    request(rendered.http).flush(PAGE);
    site(rendered.http).flush(SITE);
    await settle(rendered.harness.fixture);
    await useLanguage('de');
    await settle(rendered.harness.fixture);
    request(rendered.http, 'de').flush({ ...PAGE, locale: 'de', title: 'Datenschutzerklärung' });
    // the site settings are language independent and read once per page load
    rendered.http.expectNone('/api/site');
    await settle(rendered.harness.fixture);

    expect(TestBed.inject(TranslocoService).getActiveLang()).toBe('de');
    expect(find(root, 'h1').textContent).toBe('Datenschutzerklärung');
  });

  describe('template notice', () => {
    const NOTICE = 'Template, have it reviewed by a lawyer before going live.';
    const notice = (root: HTMLElement): Element | null =>
      root.querySelector('bx-legal-layout bx-alert');

    it('shows the notice while the site setting is on, in the server HTML as well', async () => {
      const rendered = await render('server');
      const root = await open(rendered);

      request(rendered.http).flush(PAGE);
      site(rendered.http).flush(SITE);
      await settle(rendered.harness.fixture);

      expect(find(root, 'bx-legal-layout bx-alert').textContent).toContain(NOTICE);
      expect(find(root, 'bx-alert').getAttribute('data-tone')).toBe('info');
    });

    it('shows no notice while the site setting is off', async () => {
      const rendered = await render('browser');
      const root = await open(rendered);

      request(rendered.http).flush(PAGE);
      site(rendered.http).flush({ ...SITE, legal: { templateNotice: false } });
      await settle(rendered.harness.fixture);

      expect(find(root, 'h1').textContent).toBe('Privacy policy');
      expect(notice(root)).toBeNull();
    });

    it.each<[string, () => { body: object; init: object }]>([
      [
        'the request fails',
        () => ({ body: {}, init: { status: 500, statusText: 'Server Error' } }),
      ],
      [
        'the request is not found',
        () => ({ body: {}, init: { status: 404, statusText: 'Not Found' } }),
      ],
      ['the answer has no legal setting', () => ({ body: { siteName: 'Basic Demo' }, init: {} })],
      ['the legal setting is empty', () => ({ body: { ...SITE, legal: {} }, init: {} })],
      [
        'the setting is null',
        () => ({ body: { ...SITE, legal: { templateNotice: null } }, init: {} }),
      ],
    ])('shows the notice and the page when %s', async (_name, answer) => {
      const rendered = await render('server');
      const root = await open(rendered);
      const { body, init } = answer();

      request(rendered.http).flush(PAGE);
      site(rendered.http).flush(body, init);
      await settle(rendered.harness.fixture);

      expect(find(root, 'h1').textContent).toBe('Privacy policy');
      expect(find(root, 'bx-legal-layout bx-alert').textContent).toContain(NOTICE);
      expect(rendered.response.status).toBeUndefined();
    });

    it('hands the unreadable site settings over to the browser, which shows the notice at once', async () => {
      const server = await render('server');

      await open(server);
      request(server.http).flush(PAGE);
      site(server.http).flush({}, { status: 500, statusText: 'Server Error' });

      expect(TestBed.inject(TransferState).get(SITE_UNAVAILABLE, false)).toBe(true);
      const transferred = TestBed.inject(TransferState).get(PAGE_STATE, null);
      TestBed.resetTestingModule();

      const rendered = await render('browser');

      TestBed.inject(TransferState).set(SITE_UNAVAILABLE, true);
      TestBed.inject(TransferState).set(PAGE_STATE, transferred);
      const root = await open(rendered);

      rendered.http.expectNone(
        request => request.url.startsWith('/api/legal/') || request.url === '/api/site',
      );
      await settle(rendered.harness.fixture);

      expect(root.querySelector('bx-skeleton')).toBeNull();
      expect(find(root, 'h1').textContent).toBe('Privacy policy');
      expect(root.querySelector('bx-legal-layout bx-alert')).not.toBeNull();
      // a polite alert created in the browser fills its status region one frame later
      await frame();
      await settle(rendered.harness.fixture);
      expect(find(root, 'bx-legal-layout bx-alert').textContent).toContain(NOTICE);
      expect(TestBed.inject(TransferState).get(SITE_UNAVAILABLE, false)).toBe(false);
    });

    it('does not mark the site settings unavailable when they were read', async () => {
      const rendered = await render('server');

      await open(rendered);
      request(rendered.http).flush(PAGE);
      site(rendered.http).flush(SITE);

      expect(TestBed.inject(TransferState).get(SITE_UNAVAILABLE, false)).toBe(false);
    });

    it('lets only the page request decide the state: a failing page stays an error', async () => {
      const rendered = await render('server');
      const root = await open(rendered);

      request(rendered.http).flush({}, { status: 500, statusText: 'Server Error' });
      await settle(rendered.harness.fixture);

      expect(root.querySelector('bx-error-state')).not.toBeNull();
      expect(notice(root)).toBeNull();
    });

    it('reads the notice in the new language', async () => {
      const rendered = await render('browser');
      const root = await open(rendered);

      request(rendered.http).flush(PAGE);
      site(rendered.http).flush(SITE);
      await settle(rendered.harness.fixture);
      await useLanguage('de');
      await settle(rendered.harness.fixture);
      request(rendered.http, 'de').flush({ ...PAGE, locale: 'de' });
      await settle(rendered.harness.fixture);
      await frame();
      await settle(rendered.harness.fixture);

      expect(find(root, 'bx-legal-layout bx-alert').textContent).toContain(
        'Vorlage, vor der Veröffentlichung rechtlich prüfen lassen.',
      );
    });
  });
});

describe('Developer section of the legal page', () => {
  const credit: OperatorDeveloper = {
    company: 'Agency',
    street: null,
    postalCode: null,
    city: null,
    countryCode: null,
    phone: maskContact('phone', '+49 30 5550142'),
    email: maskContact('email', 'credit@example.org'),
    url: null,
  };

  it.each([
    ['legal-notice', credit, 1],
    ['legal-notice', { ...credit, company: '  ' }, 0],
    ['privacy', credit, 0],
  ] as const)(
    'renders after the published text only for a filled imprint (%s, %s)',
    async (slug, developer, count) => {
      const rendered = await render('browser', slug);
      const root = await open(rendered, '/en/' + slug);
      rendered.http.expectOne('/api/legal/en/' + slug).flush({
        ...PAGE,
        slug,
        bodyHtml: '<h2>Published project section</h2><p>Published revision</p>',
      });
      site(rendered.http).flush(SITE);
      await settle(rendered.harness.fixture);
      if (slug === 'legal-notice') {
        rendered.http
          .expectOne('/api/operator')
          .flush({ legalName: 'Operator', contacts: {}, developer });
      }
      await settle(rendered.harness.fixture);
      expect(root.querySelectorAll('bx-developer-imprint')).toHaveLength(count);
      if (count === 1) {
        expect(
          Array.from(root.querySelectorAll('.text h2')).map(heading => heading.textContent),
        ).toEqual(['Published project section', 'Website development and agency']);
        expect(root.querySelectorAll('.entries a[href$="#section-2"]')).toHaveLength(2);
        expect(find(root, '.text').lastElementChild?.tagName).toBe('BX-DEVELOPER-IMPRINT');
        expect(find(root, '.text').nextElementSibling?.tagName).toBe('BX-ALERT');
      }
    },
  );
});
