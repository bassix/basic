import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PLATFORM_ID, TransferState } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { provideCoreTexts, useLanguage } from '../../../testing/texts';

import { CONTACT_TOKEN_STATE, ContactForm } from './contact-form/contact-form';

describe('contact module embeds', () => {
  it.each(['server', 'browser'])(
    '%s renders nothing and requests no token or contact API while off',
    async platform => {
      for (const state of ['missing', 'off', 'failing']) {
        TestBed.configureTestingModule({
          providers: [
            provideHttpClient(),
            provideHttpClientTesting(),
            provideRouter([]),
            provideCoreTexts(),
            { provide: PLATFORM_ID, useValue: platform },
          ],
        });
        await useLanguage();
        const fixture = TestBed.createComponent(ContactForm);
        const http = TestBed.inject(HttpTestingController);
        fixture.detectChanges();
        const root = fixture.nativeElement as HTMLElement;
        expect(root.children).toHaveLength(0);
        http.expectNone('/api/forms/token');
        http.expectNone(request => request.url.startsWith('/api/contact'));
        http
          .expectOne('/api/site')
          .flush(
            state === 'missing' ? {} : { modules: [] },
            state === 'failing' ? { status: 503, statusText: 'Unavailable' } : {},
          );
        fixture.detectChanges();
        expect(root.children).toHaveLength(0);
        expect(TestBed.inject(TransferState).hasKey(CONTACT_TOKEN_STATE)).toBe(false);
        http.expectNone('/api/forms/token');
        http.expectNone(request => request.url.startsWith('/api/contact'));
        http.verify();
        TestBed.resetTestingModule();
      }
    },
  );
});
