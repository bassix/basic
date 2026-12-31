import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { ContentPreviewApi } from './content-preview';

describe('ContentPreviewApi', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }),
  );
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('renders the explicit content locale and unsaved source without a post write', () => {
    const result = jest.fn();
    TestBed.inject(ContentPreviewApi).render('fr', 'A draft **before saving**.').subscribe(result);
    const request = TestBed.inject(HttpTestingController).expectOne('/api/admin/blog/preview');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      locale: 'fr',
      bodyMarkdown: 'A draft **before saving**.',
    });
    request.flush({ bodyHtml: '<p>A draft <strong>before saving</strong>.</p>' });
    expect(result).toHaveBeenCalledWith({
      bodyHtml: '<p>A draft <strong>before saving</strong>.</p>',
    });
  });

  it('sends unsaved blocks with the explicit locale and returns the public projection', () => {
    const result = jest.fn();
    const block = {
      type: 'cta',
      version: 1,
      shared: {},
      translations: { de: { heading: 'Reden' } },
      omittedIn: [],
    } as const;
    TestBed.inject(ContentPreviewApi).renderBlocks('de', [block]).subscribe(result);
    const request = TestBed.inject(HttpTestingController).expectOne(
      '/api/admin/blog/blocks-preview',
    );
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ locale: 'de', blocks: [block] });
    request.flush({ blocks: [{ id: 'a', type: 'cta', fields: { heading: 'Reden' } }] });
    expect(result).toHaveBeenCalledWith({
      blocks: [{ id: 'a', type: 'cta', fields: { heading: 'Reden' } }],
    });
  });
});
