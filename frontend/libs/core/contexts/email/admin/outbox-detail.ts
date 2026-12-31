import { DOCUMENT, isPlatformBrowser, NgTemplateOutlet } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  PLATFORM_ID,
  signal,
  viewChild,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { OutboxApi, type OutboxDetail, type OutboxEvent, toApiError } from '@basic/api';
import {
  AccordionItem,
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  ErrorState,
  FormatDate,
  IconButton,
  MailPreview,
  RateLimitNotice,
  Skeleton,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  ADMIN_LIST_IDS,
  AdminListPreferences,
  AdminPageLabel,
  normalizeAdminListRoute,
  standardListProfile,
} from '@basic/features/admin-layout';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import { AdminLayout } from '@basic/templates';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, map } from 'rxjs';

import { adminMutation } from '../../../features/admin-layout/admin-save-recovery/admin-save-failure';

import { MailClipboard } from './mail-clipboard';
import { canRetryCopy, failureReason, kindLabelKey, mailState, SENDING_TONES } from './mail-status';

const CONTENT_KINDS = new Set([
  'contact-operator',
  'contact-confirmation',
  'contact-reply',
  'mail-account-test',
  'comment-notification',
  'system-notice',
]);

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminPageActions,
    NgTemplateOutlet,
    AccordionItem,
    Alert,
    Badge,
    Button,
    Card,
    Dialog,
    ErrorState,
    FormatDate,
    IconButton,
    MailPreview,
    RateLimitNotice,
    RouterLink,
    Skeleton,
    TranslocoPipe,
  ],
  selector: 'bx-admin-outbox-detail',
  styleUrl: './outbox-detail.scss',
  templateUrl: './outbox-detail.html',
})
export class AdminOutboxDetail {
  private readonly api = inject(OutboxApi);
  private readonly route = inject(ActivatedRoute);
  private readonly document = inject(DOCUMENT);
  private readonly transloco = inject(TranslocoService);
  private readonly toast = inject(ToastService);
  private readonly lang = toSignal(this.transloco.langChanges$);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly standaloneHeading = !inject(AdminLayout, {
    optional: true,
  });
  private focusedId = '';
  protected readonly session = inject(AdminSession);
  protected readonly id = toSignal(
    this.route.paramMap.pipe(map(params => params.get('id') ?? '')),
    { requireSync: true },
  );
  private readonly params = toSignal(this.route.queryParams, {
    initialValue: {},
  });
  private readonly preferences = inject(AdminListPreferences);
  protected readonly query = computed(() => {
    const profile = standardListProfile(25);
    const resolved = normalizeAdminListRoute(
      this.params(),
      { page: 'page', size: 'size' },
      profile,
      this.preferences.read(this.session.me()?.id, ADMIN_LIST_IDS.mailOutbox, profile),
    );
    return {
      ...resolved.queryParams,
      page: Math.min(100000, resolved.state.page),
    };
  });
  protected readonly detail = rxResource({
    params: () => this.id(),
    stream: ({ params }) => this.api.get(params),
  });
  protected readonly row = computed(() =>
    this.detail.hasValue() ? this.detail.value() : undefined,
  );
  protected readonly preview = rxResource({
    params: () => {
      const row = this.row();
      return row && this.canOpenContent(row) ? row.id : undefined;
    },
    stream: ({ params }) => this.api.preview(params),
  });
  protected readonly state = computed(() => {
    const row = this.row();
    return row ? mailState(row) : 'waiting';
  });
  protected readonly tones = SENDING_TONES;
  protected readonly kindLabel = kindLabelKey;
  protected readonly reason = failureReason;
  protected readonly clipboard = new MailClipboard();
  protected readonly action = signal<'resend' | 'archive' | null>(null);
  protected readonly actionBusy = signal(false);
  protected readonly actionError = signal<string | null>(null);
  protected readonly retryAfter = signal<number | null>(null);
  protected readonly resendSource = signal<OutboxDetail['resendSource']>(undefined);
  protected readonly newMail = signal<string | null>(null);
  protected readonly downloadBusy = signal(false);
  protected readonly downloadError = signal(false);
  protected readonly mailHeaders = computed(() => {
    const headers = this.preview.hasValue() ? this.preview.value().headers : null;
    return typeof headers === 'string'
      ? headers
      : Array.isArray(headers)
        ? headers.join('\n')
        : Object.entries(headers ?? {})
            .map(([key, value]) => `${key}: ${value}`)
            .join('\n');
  });
  constructor() {
    effect(() => {
      this.id();
      this.newMail.set(null);
      this.clipboard.failed.set(null);
      this.action.set(null);
      this.downloadError.set(false);
    });
    const label = inject(AdminPageLabel);
    effect(() => {
      this.lang();
      const row = this.row();
      label.set(
        row
          ? row.subject?.trim()
            ? row.subject
            : this.transloco.translate(kindLabelKey(row.kind))
          : this.transloco.translate('mail.outboxCaption'),
      );
    });
    inject(DestroyRef).onDestroy(() => label.set(null));
    afterRenderEffect(() => {
      if (!this.browser || !this.row()) return;
      const heading =
        this.heading()?.nativeElement ??
        this.host.nativeElement.closest('bx-admin-layout')?.querySelector<HTMLElement>('h1');
      if (heading && this.focusedId !== this.id()) {
        heading.tabIndex = -1;
        heading.focus();
        this.focusedId = this.id();
      }
    });
  }
  protected canOpenContent(row: OutboxDetail): boolean {
    return (
      this.session.can('mail.outbox.manage') && CONTENT_KINDS.has(row.kind) && row.snapshotAvailable
    );
  }
  protected canResend(row: OutboxDetail): boolean {
    return (
      this.session.can('mail.outbox.manage') && CONTENT_KINDS.has(row.kind) && !!row.resendSource
    );
  }
  protected canArchive(row: OutboxDetail): boolean {
    return this.session.can('mail.outbox.manage') && canRetryCopy(row);
  }
  protected recipient(
    row: Pick<OutboxDetail, 'recipient' | 'recipientRole' | 'recipientName'>,
  ): string {
    return row.recipientRole === 'internal'
      ? this.transloco.translate('mail.recipientInternal')
      : row.recipientName && row.recipient
        ? `${row.recipientName} <${row.recipient}>`
        : (row.recipient ?? '');
  }
  protected source(row: OutboxDetail): string | null {
    return this.session.can('contact.read') && row.sourceType === 'contact' && row.sourceLinkId
      ? `/contact/requests/${encodeURIComponent(row.sourceLinkId)}`
      : null;
  }
  protected copyReason(row: OutboxDetail): string | null | undefined {
    return [...(row.delivery ?? row.timeline ?? [])]
      .reverse()
      .find(event => event.dimension === 'filing')?.reason;
  }
  protected parts(value: string): readonly string[] {
    return value.split(/(?<=[@.-])/u);
  }
  protected step(event: OutboxEvent): string {
    const key = `mail.step.${event.dimension === 'filing' ? 'copy.' : event.dimension === 'delivery' ? 'delivery.' : ''}${event.state}`;
    const aliases: Readonly<Record<string, string>> = {
      'mail.step.sent': 'mail.step.accepted',
      'mail.step.scheduled': 'mail.step.queued',
      'mail.step.paused': 'mail.state.paused',
      'mail.step.copy.unavailable': 'mail.step.copy.skipped',
      'mail.step.copy.storing': 'mail.step.copy.pending',
    };
    const known =
      event.dimension === 'sending'
        ? ['queued', 'sending', 'accepted', 'failed', 'cancelled', 'unknown']
        : event.dimension === 'filing'
          ? ['pending', 'stored', 'skipped', 'failed', 'unknown']
          : ['bounced', 'policy', 'delayed', 'other'];
    return aliases[key] ?? (known.includes(event.state) ? key : 'mail.step.unknown');
  }
  protected technical(row: OutboxDetail): readonly { key: string; value: string }[] {
    return [
      { key: 'mail.messageId', value: row.messageId },
      { key: 'mail.account', value: row.accountId },
      { key: 'mail.folder', value: row.folder },
      { key: 'mail.detail.copyNumber', value: row.uid?.toString() },
      {
        key: 'mail.detail.reasonCodes',
        value: [
          ...new Set(
            [
              row.failureReason,
              ...(row.delivery ?? row.timeline ?? []).map(event => event.reason),
            ].filter(Boolean),
          ),
        ].join('\n'),
      },
    ].filter((fact): fact is { key: string; value: string } => !!fact.value);
  }
  protected async download(row: OutboxDetail): Promise<void> {
    if (!this.canOpenContent(row) || this.downloadBusy()) return;
    this.downloadError.set(false);
    this.downloadBusy.set(true);
    try {
      const blob = await firstValueFrom(this.api.eml(row.id));
      const view = this.document.defaultView;
      if (!view) throw new Error('Download requires a browser');
      const url = view.URL.createObjectURL(blob);
      try {
        const link = this.document.createElement('a');
        link.href = url;
        link.download = `${row.id}.eml`;
        link.click();
      } finally {
        view.URL.revokeObjectURL(url);
      }
    } catch {
      this.downloadError.set(true);
    } finally {
      this.downloadBusy.set(false);
    }
  }
  protected async openAction(action: 'resend' | 'archive', row: OutboxDetail): Promise<void> {
    if (this.actionBusy() || (action === 'resend' ? !this.canResend(row) : !this.canArchive(row)))
      return;
    this.actionError.set(null);
    this.retryAfter.set(null);
    this.resendSource.set(undefined);
    this.action.set(action);
    if (action === 'resend') await this.readSource(row.id);
  }
  private async readSource(id: string): Promise<void> {
    this.actionBusy.set(true);
    try {
      const row = await firstValueFrom(this.api.get(id));
      this.resendSource.set(row.resendSource);
      if (!row.resendSource) this.actionError.set('mail.sourceGone');
    } catch (error: unknown) {
      const problem = toApiError(error);
      if (problem.status === 429) this.retryAfter.set(problem.retryAfter ?? 60);
      this.actionError.set(problem.status === 404 ? 'mail.sourceGone' : 'mail.detailFailed');
    } finally {
      this.actionBusy.set(false);
    }
  }
  protected async confirm(row: OutboxDetail): Promise<void> {
    const action = this.action();
    const source = this.resendSource();
    if (
      !action ||
      this.actionBusy() ||
      this.actionError() === 'mail.resendUnknown' ||
      (action === 'resend' ? !source : !this.canArchive(row))
    )
      return;
    this.actionBusy.set(true);
    this.actionError.set(null);
    this.retryAfter.set(null);
    try {
      if (action === 'resend' && source) {
        const result = await firstValueFrom(
          adminMutation(this.api.resend(row.id, source.version), 'outcome'),
        );
        this.newMail.set(result.intentId);
      } else {
        await firstValueFrom(adminMutation(this.api.archiveRetry(row.id), 'outcome'));
        this.toast.show(this.transloco.translate('mail.detail.archiveQueued'), {
          kind: 'success',
        });
      }
      this.action.set(null);
    } catch (error: unknown) {
      const problem = toApiError(error);
      if (problem.status === 429) this.retryAfter.set(problem.retryAfter ?? 60);
      else if (
        action === 'resend' &&
        problem.status === 409 &&
        problem.code === 'version_conflict'
      ) {
        this.resendSource.set(undefined);
        this.actionError.set('mail.detail.actionConflict');
        await this.readSource(row.id);
      } else if (action === 'resend' && problem.status === 409 && problem.code === 'source_gone') {
        this.resendSource.set(undefined);
        this.actionError.set('mail.sourceGone');
      } else
        this.actionError.set(
          action === 'resend' && (problem.status === 0 || problem.status >= 500)
            ? 'mail.resendUnknown'
            : 'mail.actionFailed',
        );
    } finally {
      this.actionBusy.set(false);
    }
  }
}
