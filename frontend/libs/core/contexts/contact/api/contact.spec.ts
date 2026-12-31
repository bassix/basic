import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { HttpEventType, provideHttpClient, withFetch } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { type FormToken } from '@basic/api';
import { firstValueFrom } from 'rxjs';

import {
  CONTACT_CSRF_FIELD,
  CONTACT_LIMITS,
  ContactApi,
  type ContactAttachmentEvent,
} from './contact';

const TOKEN: FormToken = {
  ts0: 1761652800,
  ts: 1761652800,
  nonce: 'a'.repeat(32),
  sig: 'b'.repeat(64),
};

describe('ContactApi', () => {
  let http: HttpTestingController;
  let api: ContactApi;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withFetch()), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(ContactApi);
  });

  afterEach(() => http.verify());

  it('asks for the contact token outside the transfer cache (the answer is no-store)', () => {
    void firstValueFrom(api.token());
    const request = http.expectOne(item => item.url === '/api/forms/token');

    expect(request.request.params.keys()).toEqual(['form']);
    expect(request.request.params.get('form')).toBe('contact');
    expect(request.request.transferCache).toBe(false);
  });

  it('refreshes with the complete old token, never cached', () => {
    void firstValueFrom(api.token(TOKEN));
    const request = http.expectOne(item => item.url === '/api/forms/token');

    expect(request.request.params.keys().sort()).toEqual(['form', 'nonce', 'sig', 'ts', 'ts0']);
    expect(request.request.params.get('ts0')).toBe(String(TOKEN.ts0));
    expect(request.request.params.get('sig')).toBe(TOKEN.sig);
    expect(request.request.transferCache).toBe(false);
  });

  it('uploads an attachment as multipart with the form token, an empty honeypot and the script header', () => {
    const file = new File(['%PDF-1.4'], 'plan.pdf', { type: 'application/pdf' });
    const events: ContactAttachmentEvent[] = [];

    api.upload(file, TOKEN).subscribe(value => events.push(value));
    const request = http.expectOne('/api/contact/attachments');
    const body = request.request.body as FormData;

    expect(request.request.method).toBe('POST');
    expect(body.get('file')).toBe(file);
    expect([
      body.get('hp'),
      body.get('ts0'),
      body.get('ts'),
      body.get('nonce'),
      body.get('sig'),
    ]).toEqual(['', String(TOKEN.ts0), String(TOKEN.ts), TOKEN.nonce, TOKEN.sig]);
    expect(request.request.headers.get('X-Requested-With')).toBe('XMLHttpRequest');
    expect(request.request.headers.has('Content-Type')).toBe(false);
    request.event({ type: HttpEventType.UploadProgress, loaded: 5, total: 10 });
    request.flush(
      { token: 't'.repeat(32), name: 'plan.pdf', bytes: 8 },
      { status: 201, statusText: 'Created' },
    );

    expect(events).toEqual([
      { kind: 'progress', share: 0.5 },
      { kind: 'done', receipt: { token: 't'.repeat(32), name: 'plan.pdf', bytes: 8 } },
    ]);
  });

  it('posts the request as JSON to /api/contact', () => {
    const body = {
      ...TOKEN,
      name: 'Jo',
      email: 'jo@example.org',
      message: 'Ten characters at least.',
      locale: 'en' as const,
      hp: '',
    };

    void firstValueFrom(api.send(body));
    const request = http.expectOne('/api/contact');

    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual(body);
  });
});

describe('contact form contract', () => {
  const openapi = JSON.parse(
    readFileSync(
      join(__dirname, '..', '..', '..', '..', '..', '..', 'docs', 'api', 'openapi.json'),
      'utf8',
    ),
  ) as {
    components: {
      schemas: {
        ContactRequest: {
          required: string[];
          properties: Record<
            string,
            {
              type?: string;
              description?: string;
              minLength?: number;
              maxLength?: number;
              enum?: string[];
            }
          >;
        };
      };
    };
  };
  const schema = openapi.components.schemas.ContactRequest;

  it('uses the field limits of the API', () => {
    expect(schema.properties['name']).toMatchObject({
      minLength: CONTACT_LIMITS.name.min,
      maxLength: CONTACT_LIMITS.name.max,
    });
    expect(schema.properties['subject']?.maxLength).toBe(CONTACT_LIMITS.subject.max);
    expect(schema.properties['message']).toMatchObject({
      minLength: CONTACT_LIMITS.message.min,
      maxLength: CONTACT_LIMITS.message.max,
    });
    expect(schema.properties['subject']?.minLength).toBeUndefined();
  });

  it('sends every field the API requires', () => {
    expect(schema.required.sort()).toEqual(
      ['name', 'email', 'message', 'ts0', 'ts', 'nonce', 'sig'].sort(),
    );
    expect(schema.properties['locale']?.enum).toEqual(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']);
  });

  it('documents the optional legacy field and its conditional acknowledgement meaning', () => {
    expect(schema.required).not.toContain('consent');
    expect(schema.properties['consent']?.type).toBe('boolean');
    expect(schema.properties['consent']?.description).toContain('ignored otherwise');
  });

  it('names the stateless CSRF field as Symfony checks it (docs/security.md)', () => {
    expect(CONTACT_CSRF_FIELD).toEqual({ name: '_token', value: 'csrf-token' });
  });
});
