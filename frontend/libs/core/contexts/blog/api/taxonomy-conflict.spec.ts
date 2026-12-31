import { HttpErrorResponse } from '@angular/common/http';

import { toApiError } from '../../../api/api-client';

import { taxonomyConflict } from './index';

const change = {
  id: '019abaaa-0000-7000-8000-000000000001',
  locale: 'fr',
  slug: 'atelier',
  newSlug: 'atelier-2',
};

describe('informed taxonomy slug proposals', () => {
  it('keeps only the positive proposal fields for an actual name conflict', () => {
    const body = {
      code: 'name_conflict',
      slugChanges: [{ ...change, token: 'private-canary' }],
      detail: 'private-canary',
    };
    const problem = toApiError(new HttpErrorResponse({ status: 409, error: JSON.stringify(body) }));
    expect(problem.taxonomy).toEqual({ slugChanges: [change] });
    expect(JSON.stringify(problem)).not.toContain('private-canary');
    expect(toApiError(new HttpErrorResponse({ status: 403, error: body })).taxonomy).toBe(
      undefined,
    );
    expect(
      toApiError(
        new HttpErrorResponse({ status: 409, error: { ...body, code: 'version_conflict' } }),
      ).taxonomy,
    ).toBe(undefined);
  });

  it.each([
    null,
    {},
    { slugChanges: [] },
    { slugChanges: 'text' },
    { slugChanges: [change, { ...change, id: '../internal' }] },
    { slugChanges: [{ ...change, locale: 'unknown' }] },
    { slugChanges: [{ ...change, newSlug: 'https://example.invalid' }] },
    { slugChanges: [{ ...change, newSlug: 'x'.repeat(161) }] },
    { slugChanges: [{ ...change, slug: 'name\n' }] },
    { slugChanges: Array.from({ length: 10001 }, () => change) },
  ])(
    'refuses an incomplete or malformed proposal without retaining a partial confirmation',
    body => {
      expect(taxonomyConflict(body)).toBe(undefined);
    },
  );
});
