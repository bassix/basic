import { type OutboxRow } from '@basic/api';

import { addressParts, failureReason, kindLabelKey, mailState, SENDING_TONES } from './mail-status';

describe('outbox presentation', () => {
  it.each([
    ['', ['']],
    ['undivided', ['undivided']],
    ['first.last-name@example.invalid', ['first.', 'last-', 'name@', 'example.', 'invalid']],
    ['name+tag@sub.example.invalid', ['name+tag@', 'sub.', 'example.', 'invalid']],
    ['łukasz@przykład.invalid', ['łukasz@', 'przykład.', 'invalid']],
    ['a..b-@', ['a.', '.', 'b-', '@']],
  ])('splits %s after address break points without changing its content', (value, parts) => {
    expect(addressParts(value)).toEqual(parts);
    expect(addressParts(value).join('')).toBe(value);
  });

  it.each([
    ['failed', 'bounced', 'sink', 'failed', 'error'],
    ['accepted', 'bounced', 'sink', 'bounced', 'error'],
    ['unknown', 'policy', 'sink', 'policy', 'error'],
    ['unknown', 'delayed', 'account', 'unknown', 'warning'],
    ['accepted', 'delayed', 'sink', 'delayed', 'warning'],
    ['cancelled', null, 'sink', 'cancelled', 'neutral'],
    ['paused', null, 'account', 'paused', 'warning'],
    ['queued', null, 'sink', 'waiting', 'info'],
    ['scheduled', null, 'account', 'waiting', 'info'],
    ['sending', null, 'sink', 'sending', 'info'],
    ['accepted', null, 'sink', 'sink', 'warning'],
    ['sent', null, 'sink', 'sink', 'warning'],
    ['accepted', 'other', 'account', 'sent', 'success'],
    ['sent', null, 'environment-bootstrap', 'sent', 'success'],
  ])('uses the first matching state for %s / %s / %s', (sending, report, route, state, tone) => {
    const actual = mailState({
      sending,
      route,
      deliveryReport: report ? { kind: report, at: '' } : null,
    } as OutboxRow);
    expect(actual).toBe(state);
    expect(SENDING_TONES[actual]).toBe(tone);
  });
  it.each([
    [2, 0],
    [0, 1],
    [0, 0],
  ])('warns for campaign failures (%s) or unknown outcomes (%s)', (failed, unknown) => {
    const row: OutboxRow = {
      id: 'campaign',
      kind: 'newsletter',
      createdAt: '',
      subject: 'Campaign',
      sending: 'sent',
      filing: 'unavailable',
      route: 'account',
      sourceType: 'newsletter',
      sourceId: 'campaign',
      snapshotAvailable: false,
      aggregate: { selected: 128, accepted: 126, failed, unknown, skipped: 0 },
    };
    const state = mailState(row);
    expect(state).toBe(failed + unknown > 0 ? 'partial' : 'sent');
    expect(SENDING_TONES[state]).toBe(failed + unknown > 0 ? 'warning' : 'success');
  });
  it.each([
    ['smtp_550', 'smtp5', 'address', null],
    ['smtp_451', 'smtp4', 'later', null],
    ['transport_error', 'transport', 'account', '/email/settings', 'mail-smtp'],
    ...['account_unverified', 'credentials_unavailable', 'route_invalid'].map(code => [
      code,
      'account',
      'verify',
      '/email/settings',
      'smtp-verification',
    ]),
    ['operator_recipient_missing', 'operatorMissing', 'address', null],
    ['operator_recipient_reserved', 'operatorReserved', 'address', null],
    ['suppressed', 'suppressed', 'delivery', '/email/delivery'],
    ...['render_failed', 'payload_invalid', 'mail_tokens_invalid', 'snapshot_unavailable'].map(
      code => [code, 'build', 'administrator', null],
    ),
    ['mail_server_silent', 'silent', 'account', '/email/settings', 'mail-imap'],
    ['mail_time_limit_unavailable', 'noTimeLimit', 'administrator', null],
    ['mail_starttls_unsupported', 'starttls', 'account', '/email/settings', 'mail-imap'],
    ...['paused', 'budget_exhausted', 'budget_unavailable'].map(code => [
      code,
      'paused',
      'automatic',
      null,
    ]),
    ...[
      'claim_expired_twice',
      'The claim expired twice; whether the mail was sent is unknown.',
    ].map(code => [code, 'interrupted', 'ask', null]),
    ...['copy_disabled', 'excluded_or_unavailable_content', 'provider_copy_unverified'].map(
      code => [code, 'noCopy', null, null],
    ),
    ...[
      'copy_mode_invalid',
      'source_or_account_unavailable',
      'sent_search_uncertain',
      'source_erased',
    ].map(code => [code, 'copy', 'folder', '/email/settings', 'mail-copy']),
    ['smtp_550 canary@example.invalid', 'other', null, null],
    ['future_reason', 'other', null, null],
    [null, 'other', null, null],
  ])(
    'maps %s to a sentence and next step without exposing unknown text',
    (code, group, next, target, section: string | null | undefined = undefined) => {
      expect(failureReason(code)).toEqual({
        sentence: `mail.reason.${group}`,
        nextStep: next ? `mail.nextStep.${next}` : null,
        target,
        section,
        params: code?.startsWith('smtp_') && group !== 'other' ? { code: code.slice(5) } : {},
      });
    },
  );
  it('uses a real label for known kinds and a safe fallback for future kinds', () => {
    expect(kindLabelKey('contact-assignment')).toBe('mail.kindLabel.contact-assignment');
    expect(kindLabelKey('password-reset-requests')).toBe('mail.kindLabel.password-reset-requests');
    expect(kindLabelKey('future-type')).toBe('mail.kindLabel.other');
  });
});
