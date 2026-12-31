import { HttpErrorResponse } from '@angular/common/http';

import { toApiError } from './api-client';

it('keeps account, usage and comment validation codes in the typed client', () => {
  const problem = toApiError(
    new HttpErrorResponse({
      status: 422,
      error: {
        code: 'validation',
        violations: [
          { field: 'email', code: 'own_address' },
          { field: 'confirmUsage', code: 'confirmation_required' },
          { field: 'name', code: 'display_name_required' },
        ],
      },
    }),
  );

  expect(problem.violations).toEqual([
    { field: 'email', code: 'own_address' },
    { field: 'confirmUsage', code: 'confirmation_required' },
    { field: 'name', code: 'display_name_required' },
  ]);
});

it('keeps the finite future-time rule without exposing submitted values or unknown diagnostics', () => {
  const problem = toApiError(
    new HttpErrorResponse({
      status: 422,
      error: {
        code: 'validation',
        violations: [
          { field: 'publishAt', code: 'not_in_future', value: 'PRIVATE-SCHEDULE-VALUE' },
          { field: 'publishAt', code: 'PRIVATE-SERVER-DIAGNOSTIC' },
        ],
      },
    }),
  );
  expect(problem.violations).toEqual([{ field: 'publishAt', code: 'not_in_future' }]);
  expect(JSON.stringify(problem)).not.toContain('PRIVATE-SCHEDULE-VALUE');
  expect(JSON.stringify(problem)).not.toContain('PRIVATE-SERVER-DIAGNOSTIC');
});

it('retains the trashed section field rule from a server problem', () => {
  expect(
    toApiError(
      new HttpErrorResponse({
        status: 422,
        error: {
          code: 'validation',
          violations: [{ propertyPath: 'contents.0.contentId', code: 'trashed' }],
        },
      }),
    ).violations,
  ).toEqual([{ field: 'contents.0.contentId', code: 'trashed' }]);
});
