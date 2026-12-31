import { provideHttpClient, withFetch } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { type NewsletterSubscription, NewsletterApi } from './newsletter';

describe('NewsletterApi', () => {
  let http: HttpTestingController;
  let api: NewsletterApi;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withFetch()), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(NewsletterApi);
  });

  afterEach(() => http.verify());

  it('asks for the token of the form "newsletter" outside the transfer cache', () => {
    void firstValueFrom(api.token());
    const request = http.expectOne(item => item.url === '/api/forms/token');

    expect(request.request.params.get('form')).toBe('newsletter');
    expect(request.request.transferCache).toBe(false);
  });

  it('reads availability and public lists through the SSR transfer cache', async () => {
    const result = firstValueFrom(api.publicLists());
    const request = http.expectOne('/api/newsletter/lists');
    expect(request.request.transferCache).toBe(true);
    request.flush({ available: false, lists: [] });
    expect(await result).toEqual({ available: false, lists: [] });
  });

  it.each([{}, { name: null }, { name: '' }, { name: 'Zoë 李' }])(
    'posts a typed optional signup name %j outside the transfer cache',
    field => {
      const body: NewsletterSubscription = {
        email: 'reader@example.invalid',
        consent: true,
        consentText: 'Displayed consent',
        locale: 'en',
        hp: '',
        ts0: 1,
        ts: 1,
        nonce: 'n',
        sig: 's',
        ...field,
      };
      void firstValueFrom(api.subscribe(body));
      const request = http.expectOne('/api/newsletter/subscribe');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual(body);
      expect(request.request.transferCache).toBeUndefined();
      request.flush({ status: 'accepted' });
    },
  );

  it.each([
    [undefined, {}],
    ['Ada', { name: 'Ada' }],
    [null, { name: null }],
    ['', { name: '' }],
  ])('sends the optional preference name %s without changing omission semantics', (name, patch) => {
    void firstValueFrom(api.savePreferences('owner-token', 'en', ['news'], name));
    const request = http.expectOne('/api/newsletter/preferences');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      token: 'owner-token',
      locale: 'en',
      lists: ['news'],
      ...patch,
    });
    expect(request.request.transferCache).toBeUndefined();
    request.flush(null);
  });

  it('reads the owner name with the token in a body outside the transfer cache', async () => {
    const result = firstValueFrom(api.preferences('owner-token'));
    const request = http.expectOne('/api/newsletter/preferences/read');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ token: 'owner-token' });
    expect(request.request.transferCache).toBeUndefined();
    request.flush({ name: 'Zoë 李', address: 'a***@example.org' });
    expect(await result).toEqual({ name: 'Zoë 李', address: 'a***@example.org' });
  });

  it.each([
    ['confirm', '/api/newsletter/confirm'],
    ['unsubscribe', '/api/newsletter/unsubscribe'],
  ] as const)('posts the token of %s as the only member of a JSON body', (action, url) => {
    void firstValueFrom(api[action]('abc'));
    const request = http.expectOne(url);

    expect([request.request.method, request.request.body]).toEqual(['POST', { token: 'abc' }]);
  });
});
