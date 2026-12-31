import { type NewsletterSettings, type OutboxRow } from '@basic/api';
import { type BadgeTone } from '@basic/components';
import labels from '@basic/i18n/en/mail.json';

export function addressParts(value: string): readonly string[] {
  return value.split(/(?<=[@.-])/u);
}

export const SENDING_TONES = {
  partial: 'warning',
  failed: 'error',
  bounced: 'error',
  policy: 'error',
  unknown: 'warning',
  delayed: 'warning',
  cancelled: 'neutral',
  paused: 'warning',
  waiting: 'info',
  sending: 'info',
  sink: 'warning',
  sent: 'success',
} as const satisfies Readonly<Record<string, BadgeTone>>;
export type MailState = keyof typeof SENDING_TONES;

/** First match wins; a report never removes the earlier acceptance from the history. */
export function mailState(
  row: Pick<OutboxRow, 'sending' | 'route' | 'deliveryReport' | 'aggregate'>,
): MailState {
  if ((row.aggregate?.failed ?? 0) + (row.aggregate?.unknown ?? 0) > 0) return 'partial';
  if (row.sending === 'failed') return 'failed';
  if (row.deliveryReport?.kind === 'bounced' || row.deliveryReport?.kind === 'policy')
    return row.deliveryReport.kind;
  if (row.sending === 'unknown') return 'unknown';
  if (row.deliveryReport?.kind === 'delayed') return 'delayed';
  if (row.sending === 'cancelled' || row.sending === 'paused' || row.sending === 'sending')
    return row.sending;
  if (row.sending === 'queued' || row.sending === 'scheduled') return 'waiting';
  return row.route === 'sink' ? 'sink' : 'sent';
}

export function kindLabelKey(kind: string): string {
  return `mail.kindLabel.${Object.hasOwn(labels.kindLabel, kind) ? kind : 'other'}`;
}

export interface FailureReason {
  readonly sentence: string;
  readonly nextStep: string | null;
  readonly target: string | null;
  /** The section of the E-mail settings to open. */
  readonly section?: string;
  readonly params: Readonly<Record<string, string>>;
}

/** Unknown server text never enters an alert; only SMTP status codes become parameters. */
export function failureReason(code: string | null | undefined): FailureReason {
  let group = 'other';
  let next: string | null = null;
  let target: string | null = null;
  let section: string | undefined;
  const params: Record<string, string> = {};
  if (/^smtp_[45]\d\d$/.test(code ?? '')) {
    group = code?.startsWith('smtp_5') ? 'smtp5' : 'smtp4';
    next = group === 'smtp5' ? 'address' : 'later';
    params['code'] = code?.slice(5) ?? '';
  } else {
    const normalized =
      code === 'The claim expired twice; whether the mail was sent is unknown.'
        ? 'claim_expired_twice'
        : (code ?? '');
    const settings = '/email/settings';
    // Space-separated canonical codes share one sentence, next step and optional target with its section.
    const rules: readonly (readonly [string, string, string?, string?, string?])[] = [
      ['transport_error', 'transport', 'account', settings, 'mail-smtp'],
      [
        'account_unverified credentials_unavailable route_invalid',
        'account',
        'verify',
        settings,
        'smtp-verification',
      ],
      ['operator_recipient_missing', 'operatorMissing', 'address'],
      ['operator_recipient_reserved', 'operatorReserved', 'address'],
      ['suppressed', 'suppressed', 'delivery', '/email/delivery'],
      [
        'render_failed payload_invalid mail_tokens_invalid snapshot_unavailable',
        'build',
        'administrator',
      ],
      ['mail_server_silent', 'silent', 'account', settings, 'mail-imap'],
      ['mail_time_limit_unavailable', 'noTimeLimit', 'administrator'],
      ['mail_starttls_unsupported', 'starttls', 'account', settings, 'mail-imap'],
      ['paused budget_exhausted budget_unavailable', 'paused', 'automatic'],
      ['claim_expired_twice', 'interrupted', 'ask'],
      ['copy_disabled excluded_or_unavailable_content provider_copy_unverified', 'noCopy'],
      [
        'copy_mode_invalid source_or_account_unavailable sent_search_uncertain source_erased',
        'copy',
        'folder',
        settings,
        'mail-copy',
      ],
    ];
    const rule = rules.find(([codes]) => codes.split(' ').includes(normalized));
    group = rule?.[1] ?? 'other';
    next = rule?.[2] ?? null;
    target = rule?.[3] ?? null;
    section = rule?.[4];
  }
  return {
    sentence: `mail.reason.${group}`,
    nextStep: next ? `mail.nextStep.${next}` : null,
    target,
    section,
    params,
  };
}

/** The existing detail action only retries a supported, available Sent copy; campaign aggregates never qualify. */
export function canRetryCopy(row: OutboxRow): boolean {
  return (
    !row.aggregate &&
    [
      'contact-operator',
      'contact-confirmation',
      'contact-reply',
      'mail-account-test',
      'comment-notification',
      'system-notice',
    ].includes(row.kind) &&
    row.snapshotAvailable &&
    ['failed', 'unknown'].includes(row.filing) &&
    row.sending === 'accepted'
  );
}

export function newsletterSignUp(
  blockedReason: NewsletterSettings['blockedReason'],
  hasPublicList: boolean | null,
): { text: string; tone: BadgeTone } {
  if (hasPublicList === null && blockedReason === null) {
    return { text: 'admin.dashboard.kpi.mail.newsletterUnknown', tone: 'neutral' };
  }
  const reason = blockedReason ?? (hasPublicList ? null : 'no_public_list');
  const keys = {
    module_off: 'newsletterModuleOff',
    no_account: 'newsletterNoAccount',
    communication_paused: 'newsletterPaused',
    newsletter_held: 'newsletterHeld',
    no_public_list: 'newsletterNoPublicList',
  } as const;

  return reason === null
    ? { text: 'admin.dashboard.kpi.mail.newsletterVisible', tone: 'success' }
    : { text: `admin.dashboard.kpi.mail.${keys[reason]}`, tone: 'warning' };
}
