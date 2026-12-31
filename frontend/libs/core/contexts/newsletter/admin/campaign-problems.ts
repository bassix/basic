import { type ApiError } from '@basic/api';

/** The message key (under `admin.campaign.problem`) of a refused request, without exposing server diagnostics. */
export function campaignProblemOf(error: ApiError): string {
  const rule = error.violations[0];
  if (error.code === 'version_conflict') return 'conflict';
  if (error.status === 429) return 'rateLimited';
  switch (rule?.code) {
    case 'placeholder':
      return 'placeholder';
    case 'invalid':
      return rule.field === 'scheduledAt'
        ? 'invalidTime'
        : rule.field === 'recipients'
          ? 'recipients'
          : 'invalid';
    case 'unknown_list':
      return 'unknownList';
    case 'unknown_segment':
      return 'unknownSegment';
    case 'known':
    case 'erased':
    case 'suppressed':
      return rule.code;
    case 'image_source':
    case 'image_not_public':
      return rule.code === 'image_source' ? 'imageSource' : 'imageNotPublic';
    case 'document_not_public':
      return 'documentNotPublic';
    case 'media_link_invalid':
      return 'mediaLinkInvalid';
    case 'too_long':
      return 'tooLong';
    case 'required':
      return rule.field.endsWith('.subject')
        ? 'subjectRequired'
        : rule.field.endsWith('.body')
          ? 'bodyRequired'
          : 'required';
    case 'test_required':
      return 'testRequired';
    case 'count_changed':
      return 'countChanged';
    case 'no_recipients':
      return 'noRecipients';
    case 'past':
      return 'past';
    case 'newsletter_recovery':
    case 'newsletter_held':
    case 'communication_paused':
    case 'no_account':
      return rule.code;
    case 'campaign_locked':
    case 'campaign_not_draft':
    case 'campaign_not_sending':
    case 'campaign_not_paused':
    case 'campaign_not_cancellable':
      return 'locked';
    default:
      if (error.status === 0) return 'connection';
      if (error.status === 401) return 'unauthorized';
      if (error.status === 403) return 'forbidden';
      if (error.status === 404) return 'missing';
      if (error.status === 409) return 'locked';
      if (error.status === 503) return 'unavailable';
      if (error.status >= 500) return 'server';
      return 'invalidRequest';
  }
}
