import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { type FormToken } from '../../../api/form-token';

import { CommentsApi } from './comments';

const TOKEN: FormToken = { ts0: 123, ts: 456, nonce: 'signed-nonce', sig: 'signed-token' };

describe('CommentsApi', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }),
  );
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('sends a customer submission to the session route without an e-mail field', () => {
    const body = {
      ...TOKEN,
      post: 'post',
      locale: 'en' as const,
      name: 'Nickname',
      message: 'A customer comment',
      hp: '',
    };
    TestBed.inject(CommentsApi).sendCustomer(body).subscribe();
    const sent = TestBed.inject(HttpTestingController).expectOne('/api/account/comments');
    expect(sent.request.method).toBe('POST');
    expect(sent.request.body).toEqual(body);
    expect(sent.request.body).not.toHaveProperty('email');
    sent.flush({ status: 'accepted' }, { status: 202, statusText: 'Accepted' });
  });

  it('requests the independent thread page and permits only this public GET in transfer cache', () => {
    TestBed.inject(CommentsApi).list('public-post', 'de', 2).subscribe();
    const request = TestBed.inject(HttpTestingController).expectOne(
      item => item.url === '/api/comments',
    );
    expect(request.request.params.toString()).toBe('post=public-post&locale=de&comments=2');
    expect(request.request.transferCache).toBe(true);
    request.flush({ state: 'open', count: 0, page: 2, pages: 2, items: [] });
  });

  it('binds token refresh to comment, outside transfer cache, and sends private fields only in the POST body', () => {
    const api = TestBed.inject(CommentsApi);
    const http = TestBed.inject(HttpTestingController);
    api.token(TOKEN).subscribe();
    const token = http.expectOne(item => item.url === '/api/forms/token');
    expect(token.request.params.get('form')).toBe('comment');
    expect(token.request.params.get('ts0')).toBe(String(TOKEN.ts0));
    expect(token.request.transferCache).toBe(false);
    token.flush(TOKEN);
    const body = {
      ...TOKEN,
      post: 'public-post',
      locale: 'en' as const,
      parent: 'thread',
      name: 'Private name',
      email: 'private@example.invalid',
      message: '+49 30 12345678, Private Street 42',
      hp: '',
    };
    api.send(body).subscribe();
    const sent = http.expectOne('/api/comments/submissions');
    expect(sent.request.method).toBe('POST');
    expect(sent.request.body).toEqual(body);
    expect(sent.request.params.keys()).toEqual([]);
    sent.flush({ status: 'accepted' }, { status: 202, statusText: 'Accepted' });
  });
});
