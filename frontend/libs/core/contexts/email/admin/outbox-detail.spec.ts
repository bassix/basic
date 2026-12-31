import { Component, inject } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { ApiError, OutboxApi, type OutboxDetail, type OutboxPreview } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { AdminPageLabel } from '@basic/features/admin-layout';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { AdminLayout } from '@basic/templates';
import { provideTransloco } from '@jsverse/transloco';
import { type Observable, of, Subject, throwError } from 'rxjs';

import { frame, settleAlerts } from '../../../testing/dom';

import { AdminOutboxDetail } from './outbox-detail';

@Component({
  imports: [AdminLayout, AdminOutboxDetail],
  template: `<bx-admin-layout [navigation]="[]" [breadcrumbs]="[]" [heading]="label.value() ?? ''">
    <bx-admin-outbox-detail />
  </bx-admin-layout>`,
})
class FramedOutbox {
  public readonly label = inject(AdminPageLabel);
}

const item: OutboxDetail = {
  id: '11111111-1111-4111-8111-111111111111',
  kind: 'contact-reply',
  createdAt: '2026-11-10T08:00:00Z',
  subject: 'Reply to visitor',
  sending: 'accepted',
  filing: 'failed',
  route: 'account',
  sourceType: 'contact',
  sourceId: 'reply',
  sourceLinkId: 'enquiry',
  snapshotAvailable: true,
  recipient: 'visitor@example.invalid',
  messageId: '<a-b@example.invalid>',
  resendSource: { subject: 'Current reply', recipient: 'current@example.invalid', version: 5 },
  delivery: [],
};
async function render(
  manage = true,
  row = item,
  answer?: Observable<OutboxDetail>,
  content?: Observable<OutboxPreview>,
  targets = true,
  framed = false,
  context: Record<string, string> = { view: 'problems', q: 'visitor' },
) {
  const api = {
    get: jest.fn(() => answer ?? of(row)),
    preview: jest.fn(
      () =>
        content ??
        of({
          subject: 'Saved',
          html: '<p>Saved body</p>',
          text: 'Saved body',
          headers: 'X-Test: one',
        }),
    ),
    eml: jest.fn(() => of(new Blob())),
    resend: jest.fn<Observable<{ intentId: string }>, [string, number]>(() =>
      of({ intentId: 'new-message' }),
    ),
    archiveRetry: jest.fn(() => of({ archiveId: 'archive', status: 'pending' })),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: {
          paramMap: of(convertToParamMap({ id: row.id })),
          queryParams: of(context),
        },
      },
      {
        provide: AdminSession,
        useValue: {
          can: (permission: string) =>
            permission === 'mail.outbox.read' ||
            (manage && (targets || permission === 'mail.outbox.manage')),
          me: () => null,
        },
      },
      { provide: OutboxApi, useValue: api },
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminLanguage).choose('en');
  const fixture: ComponentFixture<unknown> = framed
    ? TestBed.createComponent(FramedOutbox)
    : TestBed.createComponent(AdminOutboxDetail);
  fixture.detectChanges();
  if (answer instanceof Subject || content instanceof Subject) {
    await frame();
    fixture.detectChanges();
  } else await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const dialog = root.querySelector('dialog');
  if (dialog) {
    dialog.showModal = jest.fn(() => dialog.setAttribute('open', ''));
    dialog.close = jest.fn(() => {
      dialog.removeAttribute('open');
      dialog.dispatchEvent(new Event('close'));
    });
  }
  return { fixture, root, api };
}
async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  await fixture.whenStable();
  await frame();
  await settleAlerts(fixture);
}
function click(root: HTMLElement, text: string, dialog = false): void {
  const scope = dialog ? root.querySelector('dialog') : root;
  const button = [...(scope?.querySelectorAll('button') ?? [])].find(
    button => button.textContent?.trim() === text,
  );
  if (!button) throw new Error('Missing button: ' + text);
  button.focus();
  button.click();
}

describe('AdminOutboxDetail', () => {
  it('bounds deep-link return paging locally and leaves recipient paging independent', async () => {
    const { root, api } = await render(true, item, undefined, undefined, true, false, {
      page: 'https://foreign.example.invalid',
      size: '999999',
      recipientPage: '7',
      recipientSize: '25',
      sending: 'failed',
      q: 'visitor',
    });
    expect(root.querySelector('a.back')?.getAttribute('href')).toBe(
      '/email/outbox?page=1&size=25&recipientPage=7&recipientSize=25&sending=failed&q=visitor',
    );
    expect(api.get.mock.calls).toEqual([[item.id]]);
  });
  it('uses and focuses the shell heading once when opened inside the real admin layout', async () => {
    const { root } = await render(true, item, undefined, undefined, true, true);
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    const heading = root.querySelector('h1');
    expect(heading?.textContent?.trim()).toBe(item.subject);
    expect(root.ownerDocument.activeElement).toBe(heading);
    expect(root.querySelector('bx-admin-outbox-detail h1')).toBeNull();
  });

  it('shows the saved mail immediately, preserves filters, localizes dates and copies selectable values', async () => {
    const context = {
      view: 'problems',
      q: 'visitor',
      kind: 'contact-reply',
      from: '2026-11-01',
      to: '2026-11-30',
      page: '3',
      size: '50',
      recipientPage: '7',
      recipientSize: '25',
      extra: 'keep',
    };
    const { root, fixture, api } = await render(
      true,
      item,
      undefined,
      undefined,
      true,
      false,
      context,
    );
    expect(root.querySelector('h1')?.textContent?.trim()).toBe('Reply to visitor');
    expect(root.ownerDocument.activeElement).toBe(root.querySelector('h1'));
    expect(root.querySelector('a.back')?.getAttribute('href')).toContain('view=problems&q=visitor');
    const back = root.querySelector('a.back')?.getAttribute('href') ?? '';
    for (const [key, value] of Object.entries(context)) expect(back).toContain(`${key}=${value}`);
    expect(api.get).toHaveBeenCalledWith(item.id);
    expect(api.get.mock.calls[0]).toEqual([item.id]);
    expect(root.querySelector('iframe[sandbox=""]')).not.toBeNull();
    expect(api.preview).toHaveBeenCalledWith(item.id);
    expect(root.textContent).not.toMatch(/\bAM\b|\bPM\b/);
    expect(root.querySelector('a[href="/contact/requests/enquiry"]')).not.toBeNull();
    expect(root.querySelectorAll('dd wbr').length).toBeGreaterThan(2);
    const writeText = jest.fn(() => Promise.resolve());
    Object.defineProperty(root.ownerDocument.defaultView?.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    root.querySelector<HTMLButtonElement>('button[aria-label="Copy address"]')?.click();
    await settle(fixture);
    expect(writeText).toHaveBeenCalledWith(item.recipient);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('Copied.');
    writeText.mockRejectedValueOnce(new Error('denied'));
    root.querySelector<HTMLButtonElement>('button[aria-label="Copy message ID"]')?.click();
    await settle(fixture);
    expect(writeText).toHaveBeenLastCalledWith(item.messageId);
    const technical = root.querySelectorAll('bx-accordion-item')[1];
    expect(technical?.textContent).toContain('Select it and copy it by hand.');
    expect(technical?.textContent).toContain(item.messageId);
  });
  it.each([true, false])(
    'explains failures with technical codes folded and gates target links (%s)',
    async targets => {
      const { root } = await render(
        true,
        {
          ...item,
          sending: 'failed',
          failureReason: 'transport_error',
        },
        undefined,
        undefined,
        targets,
      );
      const alert = root.querySelector('bx-alert');
      expect(alert?.textContent).toContain('This mail was not sent');
      expect(alert?.textContent).toContain('The mail server could not be reached.');
      expect(alert?.textContent).toContain('Check the sender account.');
      expect(alert?.querySelector('[role=alert]')).not.toBeNull();
      expect(alert?.querySelector('a')?.getAttribute('href')).toBe(
        targets ? '/email/settings#mail-smtp' : undefined,
      );
      expect(root.querySelector('a[href="/contact/requests/enquiry"]') !== null).toBe(targets);
      expect(alert?.textContent).not.toContain('transport_error');
      expect(root.querySelectorAll('bx-accordion-item')[1]?.textContent).toContain(
        'transport_error',
      );
    },
  );
  it('keeps every event in server order, including repeated states and acceptance before a bounce', async () => {
    const { root } = await render(true, {
      ...item,
      filing: 'stored',
      acceptedAt: item.createdAt,
      deliveryReport: { kind: 'bounced', at: '2026-11-10T09:00:00Z' },
      delivery: [
        { at: item.createdAt, dimension: 'sending', state: 'sending' },
        { at: item.createdAt, dimension: 'sending', state: 'sending' },
        { at: item.createdAt, dimension: 'sending', state: 'accepted' },
        { at: '2026-11-10T09:00:00Z', dimension: 'delivery', state: 'bounced' },
      ],
    });
    const events = [...root.querySelectorAll('ol li')];
    expect(events).toHaveLength(4);
    expect(events[2]?.textContent).toContain('Taken by the mail server');
    expect(events[3]?.textContent).toContain('Returned as undeliverable');
    expect(events[2]?.querySelector('time')?.getAttribute('datetime')).toBe(item.createdAt);
    expect(root.querySelector('bx-alert')?.textContent).toContain(
      'The mail server took it at 10/11/2026, 09:00',
    );
    expect(root.querySelector('bx-badge')?.textContent).toContain('Undeliverable');
  });
  it('labels test mode and internal recipients without exposing a stale address', async () => {
    const { root } = await render(true, { ...item, route: 'sink', recipientRole: 'internal' });
    expect(root.querySelector('bx-badge')?.textContent).toContain('Test mode');
    expect(root.textContent).toContain('Internal notification');
    expect(root.textContent).toContain('Test mode (no delivery)');
    expect(root.textContent).not.toContain(item.recipient);
    expect(root.querySelector('[aria-label="Copy address"]')).toBeNull();
  });
  it('asks for no protected content without manage permission, even with an overfilled response', async () => {
    const { root, api } = await render(false);
    expect(root.textContent).toContain('Your permissions show the state of a mail only.');
    expect(root.querySelector('bx-badge')?.textContent).toContain('Sent');
    expect(root.querySelector('.columns')).toBeNull();
    expect(root.querySelector('dialog')).toBeNull();
    expect(root.textContent).not.toContain(item.recipient);
    expect(root.textContent).not.toContain(item.messageId);
    expect(api.preview).not.toHaveBeenCalled();
    expect(api.eml).not.toHaveBeenCalled();
    expect(api.resend).not.toHaveBeenCalled();
    expect(api.archiveRetry).not.toHaveBeenCalled();
  });
  it.each(['password-reset', 'invitation'])(
    'hides token mail content and actions for %s despite stale flags',
    async kind => {
      const { root, api } = await render(true, { ...item, kind, subject: null });
      expect(root.querySelector('h1')?.textContent?.trim()).toBe(
        kind === 'invitation' ? 'Invitation' : 'Password reset',
      );
      expect(root.textContent).toContain('The content of this mail is not stored.');
      expect(root.textContent).not.toContain('Download .eml');
      expect(root.textContent).not.toContain('Send again');
      expect(api.preview).not.toHaveBeenCalled();
    },
  );
  it('names the current source, allows one call while busy and returns focus on success', async () => {
    const { root, fixture, api } = await render(true, { ...item, snapshotAvailable: false });
    expect(api.preview).not.toHaveBeenCalled();
    const pending = new Subject<{ intentId: string }>();
    api.resend.mockReturnValue(pending);
    click(root, 'Send again');
    await settle(fixture);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(root.querySelector('dialog')?.textContent).toContain('Current reply');
    expect(root.querySelector('dialog')?.textContent).toContain('current@example.invalid');
    expect(root.querySelector('dialog')?.textContent).toContain(
      'The earlier mail went to visitor@example.invalid.',
    );
    click(root, 'Send again', true);
    click(root, 'Send again', true);
    expect(api.resend).toHaveBeenCalledTimes(1);
    expect(api.resend).toHaveBeenCalledWith(item.id, 5);
    await settle(fixture);
    pending.next({ intentId: 'new-message' });
    pending.complete();
    await settle(fixture);
    expect(root.querySelector('bx-alert[data-tone=success]')?.textContent).toContain(
      'The new mail is in the queue.',
    );
    expect(
      root.querySelector(
        'a[href="/email/outbox/new-message?view=problems&q=visitor&page=1&size=25"]',
      ),
    ).not.toBeNull();
    expect(root.ownerDocument.activeElement?.textContent?.trim()).toBe('Send again');
  });
  it.each([500, 429])(
    'guards a failed resend source read (%s) until an explicit retry',
    async status => {
      const { root, fixture, api } = await render();
      api.get.mockReturnValueOnce(throwError(() => new ApiError(status, { retryAfter: 60 })));
      click(root, 'Send again');
      await settle(fixture);
      const dialog = root.querySelector('dialog');
      expect(dialog?.getAttribute('open')).toBe('');
      expect(dialog?.textContent).toContain('could not be loaded');
      expect(
        [...(dialog?.querySelectorAll('button') ?? [])].map(button => button.textContent?.trim()),
      ).toContain('Try again');
      expect(
        [...(dialog?.querySelectorAll('button') ?? [])].map(button => button.textContent?.trim()),
      ).not.toContain('Send again');
      if (status === 429) expect(dialog?.querySelector('bx-rate-limit-notice')).not.toBeNull();
      expect(api.resend).not.toHaveBeenCalled();
      click(root, 'Try again', true);
      await settle(fixture);
      expect(dialog?.textContent).toContain('Current reply');
      expect(api.resend).not.toHaveBeenCalled();
    },
  );
  it('saves the existing copy from its dialog even when its preview failed', async () => {
    const { root, fixture, api } = await render(
      true,
      item,
      undefined,
      throwError(() => new ApiError(500)),
    );
    expect(root.querySelector('.content bx-alert')?.textContent).toContain(
      'The preview could not be loaded.',
    );
    click(root, 'Save the copy again');
    await settle(fixture);
    expect(root.querySelector('dialog')?.textContent).toContain(
      'This does not send another email.',
    );
    expect(root.querySelector('dialog')?.getAttribute('open')).toBe('');
    click(root, 'Save the copy', true);
    await settle(fixture);
    expect(api.archiveRetry).toHaveBeenCalledWith(item.id);
    expect(api.resend).not.toHaveBeenCalled();
  });
  it('reloads source values after conflict and waits for another decision', async () => {
    const { root, fixture, api } = await render();
    click(root, 'Send again');
    await settle(fixture);
    api.resend.mockReturnValueOnce(
      throwError(() => new ApiError(409, { code: 'version_conflict' })),
    );
    api.get.mockReturnValue(
      of({
        ...item,
        resendSource: { subject: 'Changed source', recipient: 'new@example.invalid', version: 6 },
      }),
    );
    click(root, 'Send again', true);
    await settle(fixture);
    expect(root.querySelector('dialog')?.textContent).toContain(
      'Look at subject and recipient again before sending.',
    );
    expect(root.querySelector('dialog')?.textContent).toContain('Changed source');
    expect(api.resend).toHaveBeenCalledTimes(1);
    click(root, 'Send again', true);
    await settle(fixture);
    expect(api.resend).toHaveBeenLastCalledWith(item.id, 6);
  });
  it.each([
    [409, 'source_gone', 'no longer exists'],
    [0, '', 'It is not known whether the mail was sent again.'],
  ])('stops sending for status %s / %s', async (status, code, text) => {
    const { root, fixture, api } = await render();
    click(root, 'Send again');
    await settle(fixture);
    api.resend.mockReturnValueOnce(
      throwError(() => new ApiError(Number(status), { code: String(code) })),
    );
    click(root, 'Send again', true);
    await settle(fixture);
    const dialog = root.querySelector('dialog');
    expect(dialog?.textContent).toContain(text);
    expect(
      [...(dialog?.querySelectorAll('button') ?? [])].filter(
        button => button.textContent?.trim() === 'Send again',
      ),
    ).toHaveLength(0);
    if (status === 0)
      expect(dialog?.querySelector('a')?.textContent).toContain('Open the mail outbox');
    expect(api.resend).toHaveBeenCalledTimes(1);
  });
  it('explains copy-only retry and shows the rate limit in words before explicit retry', async () => {
    const { root, fixture, api } = await render();
    api.archiveRetry.mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 90 })));
    click(root, 'Save the copy again');
    await settle(fixture);
    expect(root.querySelector('dialog')?.textContent).toContain(
      'This does not send another email.',
    );
    click(root, 'Save the copy', true);
    await settle(fixture);
    expect(root.querySelector('bx-rate-limit-notice')?.textContent).toContain(
      '1 minute, 30 seconds',
    );
    expect(root.querySelectorAll('dialog bx-alert')).toHaveLength(1);
    expect(api.archiveRetry).toHaveBeenCalledTimes(1);
    click(root, 'Save the copy', true);
    await settle(fixture);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('The copy is being saved.');
    expect(api.resend).not.toHaveBeenCalled();
  });
  it('keeps the heading and both skeletons while loading, then exposes the retry on failure', async () => {
    const pending = new Subject<OutboxDetail>();
    const { root, fixture, api } = await render(true, item, pending);
    expect(root.querySelector('h1')?.textContent).toContain('Outbox');
    expect(root.querySelector('.content bx-skeleton')).not.toBeNull();
    expect(root.querySelector('.delivery bx-skeleton')).not.toBeNull();
    pending.error(new ApiError(500));
    await settle(fixture);
    expect(root.querySelector('bx-error-state')?.textContent).toContain('could not be loaded');
    expect(api.preview).not.toHaveBeenCalled();
  });
  it('guards detail and preview errors with usable retries and keeps delivery visible on preview failure', async () => {
    const { root, fixture, api } = await render(
      true,
      item,
      undefined,
      throwError(() => new ApiError(500)),
    );
    expect(root.querySelector('.content bx-alert')?.textContent).toContain(
      'The preview could not be loaded.',
    );
    expect(root.querySelector('bx-card')?.textContent).toContain('No events were recorded');
    click(root, 'Try again');
    await settle(fixture);
    expect(api.preview).toHaveBeenCalledTimes(2);
    TestBed.resetTestingModule();
    const failed = await render(
      true,
      item,
      throwError(() => new ApiError(500)),
    );
    expect(failed.root.querySelector('h1')).not.toBeNull();
    expect(failed.root.querySelector('bx-error-state')?.textContent).toContain(
      'This outbox entry could not be loaded.',
    );
    expect(failed.api.preview).not.toHaveBeenCalled();
  });
});
