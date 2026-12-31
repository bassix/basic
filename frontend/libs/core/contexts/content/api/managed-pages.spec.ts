import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PLATFORM_ID, TransferState } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Locale } from '@basic/i18n';

import { type PublishedContentPage } from './content-pages';
import { ManagedPagesApi, type ManagedPublicPage } from './managed-pages';

const listing: PublishedContentPage = {
  id: 'listing',
  type: 'listing',
  locale: 'en',
  path: 'journal',
  href: '/en/journal',
  title: 'Journal',
  excerpt: 'Introduction',
  publishedAt: null,
  teaserMedia: null,
  breadcrumbs: [],
  contents: [],
  seo: {
    title: '',
    description: '',
    noindex: false,
    nofollow: false,
    canonicalPath: '/en/journal?page=2',
    alternates: [],
  },
  children: [],
  topics: [{ id: 'tag', kind: 'tag', name: 'Testing', slug: 'testing', path: 'testing', count: 2 }],
  total: 25,
  page: 2,
  pages: 3,
};

let http: HttpTestingController;

/** Starts the application of a server render or of the browser with the state the server handed over. */
function start(platform: 'server' | 'browser', state: Record<string, unknown> = {}): void {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: PLATFORM_ID, useValue: platform },
    ],
  });
  http = TestBed.inject(HttpTestingController);
  const transfer = TestBed.inject(TransferState);
  for (const [key, value] of Object.entries(state))
    transfer.set(key as Parameters<typeof transfer.set>[0], value);
}

function read(locale: Locale, path: string, page: number): (ManagedPublicPage | number)[] {
  const answers: (ManagedPublicPage | number)[] = [];
  TestBed.inject(ManagedPagesApi)
    .resolve(locale, path, page)
    .subscribe({
      next: answer => answers.push(answer),
      error: (error: { status: number }) => answers.push(error.status),
    });
  return answers;
}

const answer = (body: object, status = 200): void =>
  http
    .expectOne(request => request.url.startsWith('/api/pages/'))
    .flush(body, { status, statusText: 'Test', headers: { 'Cache-Control': 'public, no-cache' } });

const handedOver = (): Record<string, unknown> =>
  JSON.parse(TestBed.inject(TransferState).toJson()) as Record<string, unknown>;

/** The state after a server render of page two of the listing. */
function rendered(body: object = listing, status = 200): Record<string, unknown> {
  start('server');
  read('en', 'journal', 2);
  answer(body, status);
  return handedOver();
}

afterEach(() => http.verify());

it('hands the resolved listing to the browser once and asks the API on the next visit', () => {
  start('browser', rendered());

  expect(read('en', 'journal', 2)).toMatchObject([
    { kind: 'listing', page: 2, tags: [{ href: '/en/journal/tag/testing' }] },
  ]);
  expect(handedOver()).toEqual({});

  const again = read('en', 'journal', 2);
  answer({ ...listing, title: 'Renamed' });
  expect(again).toMatchObject([{ name: 'Renamed' }]);
  expect(handedOver()).toEqual({});
});

it.each([
  ['de', 'journal', 2],
  ['en', 'journal/tag/testing', 2],
  ['en', 'journal', 1],
] as const)(
  'does not take the answer of another address for %s/%s page %i',
  (locale, path, page) => {
    start('browser', rendered());
    const other = read(locale, path, page);
    expect(other).toEqual([]);
    answer({ ...listing, title: 'Other' });
    expect(other).toMatchObject([{ name: 'Other' }]);
  },
);

it.each([404, 410])('hands over that the address answers %i', status => {
  start('browser', rendered({}, status));
  expect(read('en', 'journal', 2)).toEqual([status]);
});

it('hands over no temporary failure, so the browser asks again', () => {
  const state = rendered({}, 503);
  expect(state).toEqual({});
  start('browser', state);
  const retried = read('en', 'journal', 2);
  answer(listing);
  expect(retried).toMatchObject([{ kind: 'listing' }]);
});
