import { HttpErrorResponse } from '@angular/common/http';
import { ApiError, toApiError } from '@basic/api';

import { campaignProblemOf } from './campaign-problems';

describe('campaignProblemOf', () => {
  const refused = (
    status: number,
    code: string | undefined,
    rule?: { field: string; code: 'placeholder' | 'invalid' | 'test_required' | 'count_changed' },
  ) => campaignProblemOf(new ApiError(status, { code, violations: rule ? [rule] : [] }));

  it.each([
    [422, { field: 'content.de.subject', code: 'required' }, 'subjectRequired'],
    [422, { field: 'content.en.body', code: 'required' }, 'bodyRequired'],
    [422, { field: 'content.en', code: 'required' }, 'required'],
    [422, { field: 'scheduledAt', code: 'invalid' }, 'invalidTime'],
    [422, { field: 'target.lists', code: 'unknown_list' }, 'unknownList'],
    [422, { field: 'target.segmentId', code: 'unknown_segment' }, 'unknownSegment'],
    [422, { field: 'content.en.body', code: 'image_source' }, 'imageSource'],
    [422, { field: 'content.en.body', code: 'document_not_public' }, 'documentNotPublic'],
    [422, { field: 'content.en.body', code: 'media_link_invalid' }, 'mediaLinkInvalid'],
    [409, { field: 'status', code: 'newsletter_recovery' }, 'newsletter_recovery'],
    [409, { field: 'email', code: 'known' }, 'known'],
    [409, { field: 'email', code: 'erased' }, 'erased'],
    [409, { field: 'email', code: 'suppressed' }, 'suppressed'],
  ])('keeps the real client mapping for %s %j', (status, rule, key) => {
    expect(
      campaignProblemOf(
        toApiError(
          new HttpErrorResponse({
            status: Number(status),
            error: {
              code: 'validation',
              violations: [rule],
            },
          }),
        ),
      ),
    ).toBe(key);
  });

  it.each([
    [400, 'invalid_request', 'invalidRequest'],
    [422, 'invalid_request', 'invalidRequest'],
    [0, undefined, 'connection'],
    [401, undefined, 'unauthorized'],
    [403, undefined, 'forbidden'],
    [404, undefined, 'missing'],
    [503, 'store_unavailable', 'unavailable'],
    [500, undefined, 'server'],
  ])('gives a specific message for HTTP %s', (status, code, key) => {
    expect(campaignProblemOf(new ApiError(Number(status), { code }))).toBe(key);
  });

  it('names a refused text, schedule or control call by the rule the server gave', () => {
    expect([
      refused(422, 'validation', { field: 'content.en.body', code: 'placeholder' }),
      refused(422, 'validation', { field: 'content.en.subject', code: 'invalid' }),
      refused(422, 'validation', { field: 'recipients', code: 'invalid' }),
      refused(409, 'state_conflict', { field: 'status', code: 'test_required' }),
      refused(409, 'state_conflict', { field: 'expectedRecipients', code: 'count_changed' }),
      refused(409, 'version_conflict'),
      refused(429, 'rate_limited'),
      refused(409, 'state_conflict'),
      refused(500, undefined),
    ]).toEqual([
      'placeholder',
      'invalid',
      'recipients',
      'testRequired',
      'countChanged',
      'conflict',
      'rateLimited',
      'locked',
      'server',
    ]);
  });
});
