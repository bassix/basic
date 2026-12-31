import { type Locale } from '@basic/i18n';

import { type EditorProblem } from '../contexts/content/api/editor-problem';
import { type MediaConflict } from '../contexts/media/api/media-conflict';

import { type TaxonomyConflict } from './taxonomy-conflict';

/** The rule a refused campaign text, schedule or control call names (newsletter package 4). */
export const CAMPAIGN_VIOLATION_CODES = [
  'placeholder',
  'test_required',
  'count_changed',
  'no_recipients',
  'campaign_locked',
  'campaign_not_draft',
  'campaign_not_sending',
  'campaign_not_paused',
  'campaign_not_cancellable',
  'communication_paused',
  'no_account',
  'newsletter_held',
  'newsletter_recovery',
  'past',
] as const;
export type CampaignViolationCode = (typeof CAMPAIGN_VIOLATION_CODES)[number];

/** The rule a refused list, segment, manual subscriber action or campaign image names (newsletter package 5). */
export const LIST_VIOLATION_CODES = [
  'known',
  'erased',
  'suppressed',
  'unknown_list',
  'unknown_segment',
  'image_source',
  'image_not_public',
  'document_not_public',
  'media_link_invalid',
] as const;
export type ListViolationCode = (typeof LIST_VIOLATION_CODES)[number];

/** The rule a refused block value names (plan 32, `blocks.<index>.<shared|translations.<locale>>.<field>`). */
export const BLOCK_VIOLATION_CODES = [
  'not_after_from',
  'invalid_link',
  'invalid_media',
  'invalid_page',
  'invalid_embed',
  'unknown_type',
  'unknown_field',
  'too_many',
  'page_only',
] as const;
export type BlockViolationCode = (typeof BLOCK_VIOLATION_CODES)[number];

export const MEDIA_VIOLATION_CODES = [
  'alt_missing',
  'not_ready',
  'not_found',
  'version_conflict',
] as const;
export type MediaViolationCode = (typeof MEDIA_VIOLATION_CODES)[number];

/** Finite validation rules of the v4 ordered-content editor. */
export const EDITOR_VIOLATION_CODES = [
  'unavailable',
  'duplicate',
  'unknown',
  'parent_language',
  'language_in_use',
  'trashed',
] as const;

/** One catalogue supplies both the accepted response codes and their TypeScript union. */
export const API_VIOLATION_CODES = [
  ...MEDIA_VIOLATION_CODES,
  ...EDITOR_VIOLATION_CODES,
  'required',
  'own_address',
  'confirmation_required',
  'page_attached',
  'account',
  'customer',
  'staff',
  'display_name_required',
  'too_short',
  'too_long',
  'invalid',
  'unsupported',
  // a public file name that holds what the website masks: a telephone number (issue 2596)
  'contact_data',
  'listing_full',
  'language_disabled',
  'not_in_future',
  'immutable',
  'trash',
  'compromised',
  'heading',
  'email_column_missing',
  'has_account',
  // a mail of this kind went to the same account less than 15 minutes ago (issue 2513)
  'recent',
  // another registration of the same address waits for its confirmation (issue 2512)
  'pending',
  'control',
  'digits',
  'too_many_rows',
  'too_large',
  'limit',
  'vat_format',
  ...BLOCK_VIOLATION_CODES,
  ...CAMPAIGN_VIOLATION_CODES,
  ...LIST_VIOLATION_CODES,
] as const;

/** One field of a validation or conflict problem: which field and which rule, never the value (R-31-02). */
export interface ApiViolation {
  /** The dotted path of the field: `email`, `extra.<name>`, `owner.name`, `representatives.1.name`. */
  readonly field: string;
  /** `compromised`: a password found in the known leaks (R-95-31); `heading`: a legal text with its own `#` heading. */
  readonly code: (typeof API_VIOLATION_CODES)[number];
}

/**
 * A failed API request, reduced to what the callers decide on: the HTTP status (0 for a transport failure), the safe
 * `code` of an RFC 9457 problem body (`rate_limited`, `token_expired`, ...), the `Retry-After` header in whole seconds
 * and the `violations` of a validation problem (field and rule only). It never carries the URL, the query, the request
 * body or arbitrary response text: a form token holds a signature, a contact request holds personal data.
 * The optional raw reference inventory is untrusted; only the lazy publication feature validates and uses it.
 */
export class ApiError extends Error {
  public readonly editor?: EditorProblem;
  public readonly status: number;
  public readonly pageRoute?: string;
  /** The entry a `route_collision` names: its address (without language) and id. */
  public readonly routeConflict?: { readonly path: string; readonly id: string };
  public readonly code?: string;
  public readonly accountId?: string;
  /** The customer who holds the address of a `customer_exists` conflict. */
  public readonly customerId?: string;
  public readonly retryAfter?: number;
  public readonly taxonomy?: TaxonomyConflict;
  public readonly locale?: Locale;
  /** Untrusted publication inventory from a 422; validate in the publication feature before use. */
  public readonly references?: unknown;
  public readonly dependants?: unknown;
  public readonly media?: MediaConflict;
  /** Key of the text that has told the person the cause already (`explainRefusal`). */
  public readonly explanation?: string;
  public readonly violations: readonly ApiViolation[];

  constructor(
    status: number,
    details: {
      editor?: EditorProblem;
      code?: string;
      accountId?: string;
      customerId?: string;
      pageRoute?: string;
      routeConflict?: { path: string; id: string };
      retryAfter?: number;
      taxonomy?: TaxonomyConflict;
      locale?: Locale;
      references?: unknown;
      dependants?: unknown;
      media?: MediaConflict;
      violations?: readonly ApiViolation[];
      explanation?: string;
    } = {},
  ) {
    super(`API request failed with status ${String(status)}`);
    this.name = 'ApiError';
    this.editor = details.editor;
    this.explanation = details.explanation;
    this.status = status;
    this.pageRoute = details.pageRoute;
    this.routeConflict = details.routeConflict;
    this.media = details.media;
    this.references = details.references;
    this.dependants = details.dependants;
    this.code = details.code;
    this.accountId = details.accountId;
    this.customerId = details.customerId;
    this.retryAfter = details.retryAfter;
    this.taxonomy = details.taxonomy;
    this.locale = details.locale;
    this.violations = details.violations ?? [];
  }
}
