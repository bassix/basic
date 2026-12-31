import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toApiError } from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Badge,
  Button,
  ButtonGroup,
  Card,
  Checkbox,
  Dialog,
  ErrorState,
  FormatDate,
  FormatNumber,
  FormFieldWrapper,
  Icon,
  IconButton,
  MailPreview,
  MenuButton,
  Select,
  type SelectOption,
  Skeleton,
  Textarea,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { RecordCustomer } from '@basic/contexts/customers/record-customer';
import {
  AdminNavBadges,
  AdminPageLabel,
  type LeaveConfirmation,
  type TrashAction,
  trashActions,
  trashActionText,
} from '@basic/features/admin-layout';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import {
  AdminSaveFailure,
  adminMutation,
} from '@basic/features/admin-layout/admin-save-recovery/admin-save-failure';
import { formatDuration, isKnownLocale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { catchError, firstValueFrom, map, of, switchMap, tap } from 'rxjs';

import {
  type ContactConversationItem,
  ContactRepliesApi,
  type ContactReplyPreview,
  type ContactReplyStatus,
  ContactRequestsApi,
  type ContactRequestWorkStatus,
  type ContactStaff,
  conversationEntryKey,
} from '../../api';
import {
  attachmentSize,
  extraText,
  inboxContext,
  inboxProblem,
  REPLY_TONES,
  requestState,
} from '../contact-data';
import { replyBlocks, replySubject } from '../contact-reply';

export const CONTACT_ACTIONS = {
  status: 'contact.status',
  delete: 'contact.delete',
  release: 'contact.release',
  reply: 'contact.reply',
} as const;

/** One server-ordered conversation, with separate customer reply and team-only drafts. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RecordCustomer,
    AdminPageActions,
    AdminSaveRecovery,
    Alert,
    Badge,
    Button,
    ButtonGroup,
    Card,
    Checkbox,
    Dialog,
    ErrorState,
    FormatDate,
    FormatNumber,
    FormFieldWrapper,
    Icon,
    IconButton,
    MailPreview,
    MenuButton,
    RouterLink,
    Select,
    Skeleton,
    Textarea,
    TranslocoPipe,
  ],
  selector: 'bx-admin-contact-detail',
  host: { '(window:beforeunload)': 'unload($event)' },
  styleUrl: './admin-contact-detail.scss',
  templateUrl: './admin-contact-detail.html',
})
export class AdminContactDetail implements LeaveConfirmation {
  protected readonly saveFailure = new AdminSaveFailure();
  private readonly api = inject(ContactRequestsApi);
  private readonly repliesApi = inject(ContactRepliesApi);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastService);
  private readonly badges = inject(AdminNavBadges);
  private readonly transloco = inject(TranslocoService);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly lang = toSignal(this.transloco.langChanges$);
  private readonly id = toSignal(this.route.paramMap.pipe(map(params => params.get('id') ?? '')), {
    requireSync: true,
  });
  private readonly inboxQuery = toSignal(this.route.queryParamMap, { requireSync: true });
  private readonly assigneeSelect = viewChild<Select>('assigneeSelect');
  private initialReplyText = '';
  private draftRequestId = '';
  private conversationVersion = 0;
  private pendingRevision: string | null = null;
  private displayedRevision: string | null = null;
  private decideLeave: ((leave: boolean) => void) | null = null;

  protected readonly session = inject(AdminSession);
  protected readonly actions = CONTACT_ACTIONS;
  protected readonly replyTones = REPLY_TONES;
  protected readonly blocks = replyBlocks;
  protected readonly inboxParams = computed(() => inboxContext(this.inboxQuery()));
  protected readonly busy = signal(false);
  protected readonly spamming = signal(false);
  protected readonly trashActions = computed(() =>
    trashActions(this.item()?.status === 'trash', this.session.can('contact.delete')),
  );
  protected readonly trashLabel = trashActionText;
  protected readonly trashConsent = signal<TrashAction | null>(null);
  protected readonly readOnly = computed(() => this.item()?.status === 'trash');
  protected readonly leaving = signal(false);
  protected readonly kind = signal<'reply' | 'note'>('reply');
  protected readonly noteText = signal('');
  protected readonly noteId = signal('');
  protected readonly noteError = signal(false);
  protected readonly noteBusy = signal(false);
  protected readonly replyText = signal('');
  protected readonly replyId = signal('');
  protected readonly quote = signal(true);
  protected readonly replyBusy = signal(false);
  protected readonly replyError = signal('');
  protected readonly replyUnknown = signal(false);
  protected readonly replyConflict = signal(false);
  protected readonly sentNotDone = signal(false);
  protected readonly announced = signal('');
  protected readonly preview = signal<ContactReplyPreview | null>(null);
  protected readonly previewBusy = signal(false);
  protected readonly previewError = signal(false);
  protected readonly previewDraft = signal('');
  protected readonly focusTarget = signal('');
  protected readonly assigning = signal(false);
  protected readonly assignError = signal(false);
  protected readonly staffError = signal(false);
  protected readonly thread = signal<readonly ContactConversationItem[]>([]);
  protected readonly threadLoading = signal(false);
  protected readonly threadError = signal(false);
  protected readonly earlierUnread = computed(() => {
    const item = this.item();
    return (
      item?.unreadReply &&
      item.replyUpdatedAt &&
      !this.thread().some(
        row => row.kind === 'customerReply' && row.replyUpdatedAt === item.replyUpdatedAt,
      )
    );
  });
  protected readonly entryKey = conversationEntryKey;
  protected readonly firstKey = computed(
    () => this.thread().slice(0, 1).map(conversationEntryKey)[0],
  );
  /** Whether there is something before the first entry on the screen. */
  protected readonly earlier = signal(false);
  protected readonly warningId = signal<string | null>(null);
  protected readonly newer = signal(false);
  protected mailboxSize(bytes: number): string {
    const mb = bytes >= 1048576;
    return new Intl.NumberFormat(this.lang() ?? 'en', {
      style: 'unit',
      unit: mb ? 'megabyte' : 'kilobyte',
      maximumFractionDigits: 0,
    }).format(bytes / (mb ? 1048576 : 1024));
  }

  protected readonly requestError = signal<unknown>(null);
  protected readonly request = rxResource({
    params: () => this.id(),
    stream: ({ params: id }) => {
      if (this.warningId() !== id) this.warningId.set(null);
      this.newer.set(false);
      this.thread.set([]);
      this.pendingRevision = null;
      this.displayedRevision = null;
      ++this.conversationVersion;
      return this.api.get(id).pipe(
        tap(item => {
          if (item.unreadReply) this.pendingRevision = item.replyUpdatedAt ?? null;
          if (item.replyWarning) this.warningId.set(id);
        }),
        switchMap(item =>
          item.status === 'new' && !item.unreadReply && this.session.can(CONTACT_ACTIONS.status)
            ? adminMutation(
                this.api.setStatus(id, 'read', {
                  openedFrom: item.status,
                  seenAt: item.replyWarning ? item.replyUpdatedAt : null,
                }),
                'outcome',
              ).pipe(
                tap(updated => {
                  this.newer.set(updated.unreadReply === true || updated.replyWarning === true);
                  this.api.invalidate();
                  void this.badges.refresh(true);
                }),
                catchError(() => of(item)),
              )
            : of(item),
        ),
        tap(() => void this.loadConversation(undefined, id)),
        catchError(error => {
          this.requestError.set(error);
          return of(null);
        }),
      );
    },
  });
  protected readonly staff = rxResource({
    params: () => this.session.can(CONTACT_ACTIONS.status),
    stream: ({ params }) => {
      this.staffError.set(false);
      return (params ? this.api.staff() : of([])).pipe(
        catchError(() => {
          this.staffError.set(true);
          return of([]);
        }),
      );
    },
  });
  protected readonly item = computed(() => (this.request.hasValue() ? this.request.value() : null));
  protected readonly state = computed(() => {
    const item = this.item() ?? { status: 'read' as const };
    const latest = [...this.thread()]
      .reverse()
      .find(entry => entry.kind === 'reply' || entry.kind === 'customerReply');
    return requestState(
      latest
        ? {
            ...item,
            lastReply: {
              direction: latest.kind === 'customerReply' ? 'incoming' : 'outgoing',
              status: this.replyStatus(latest),
              createdAt: latest.createdAt,
            },
          }
        : item,
    );
  });
  protected readonly problem = computed(() => {
    this.lang();
    return inboxProblem(this.requestError(), key => this.transloco.translate<string>(key));
  });
  protected readonly language = computed(() => {
    const item = this.item();
    return new Intl.DisplayNames([this.lang() ?? 'en'], { type: 'language' }).of(
      item?.mailLanguage ?? item?.locale ?? 'en',
    );
  });
  protected readonly subject = computed(() => {
    const item = this.item();
    return item ? replySubject(item) : '';
  });
  protected readonly extras = computed(() =>
    Object.entries(this.item()?.extra ?? {}).map(([name, value]) => ({
      name,
      text: extraText(value),
    })),
  );
  protected readonly attachments = computed(() =>
    (this.item()?.attachments ?? []).map(file => ({ ...file, size: attachmentSize(file.bytes) })),
  );
  protected readonly staffOptions = computed<readonly SelectOption[]>(() => {
    this.lang();
    const people = this.staff.hasValue() ? this.staff.value() : [];
    const assigned = this.item()?.assignee;
    return [
      { value: '', label: this.transloco.translate('admin.contact.team.nobody') },
      ...(assigned && !people.some(person => person.id === assigned.id)
        ? [{ value: assigned.id, label: this.staffName(assigned) }]
        : []),
      ...people.map(person => ({ value: person.id, label: this.staffName(person) })),
    ];
  });
  protected readonly previewStale = computed(
    () => this.preview() !== null && this.previewDraft() !== this.draft(),
  );
  protected readonly replyInvalid = computed(
    () => !this.replyText().trim() || this.replyText().length > 20000,
  );

  constructor() {
    const label = inject(AdminPageLabel);
    effect(() => {
      this.id();
      this.session.me();
      this.item();
      this.trashConsent.set(null);
    });
    effect(() => {
      const item = this.item();
      const subject = item?.subject?.trim();
      label.set(item ? (subject === undefined || subject === '' ? item.name : subject) : null);
      if (item && item.id !== this.draftRequestId) {
        this.draftRequestId = item.id;
        this.initialReplyText = `${item.greeting.trimEnd()}\n\n`;
        this.replyText.set(this.initialReplyText);
        this.noteText.set('');
        this.kind.set('reply');
        this.noteError.set(false);
        this.assignError.set(false);
        this.previewError.set(false);
        this.focusTarget.set('');
        this.announced.set('');
        this.replyId.set('');
        this.noteId.set('');
        this.quote.set(true);
        this.preview.set(null);
        this.replyError.set('');
        this.replyUnknown.set(false);
        this.replyConflict.set(false);
        this.sentNotDone.set(false);
      }
    });
    afterRenderEffect(() => {
      const item = this.item();
      const entries = this.thread();
      if (
        !item?.unreadReply ||
        item.id !== this.id() ||
        !item.replyUpdatedAt ||
        this.threadLoading() ||
        this.threadError() ||
        !this.session.can(CONTACT_ACTIONS.status)
      )
        return;
      const entry = entries.find(
        row => row.kind === 'customerReply' && row.replyUpdatedAt === item.replyUpdatedAt,
      );
      if (
        !entry ||
        ![...this.host.querySelectorAll<HTMLElement>('[data-entry-id]')].some(
          element => element.dataset['entryId'] === conversationEntryKey(entry),
        )
      )
        return;
      this.displayedRevision = item.replyUpdatedAt;
      if (
        this.pendingRevision !== item.replyUpdatedAt ||
        this.busy() ||
        (item.status !== 'new' && item.status !== 'read' && item.status !== 'done')
      )
        return;
      // Consume the opening revision once. A later response must never arm its replacement.
      this.pendingRevision = null;
      void this.acknowledge(item.id, item.status, item.replyUpdatedAt);
    });
    afterRenderEffect(() => {
      const target = this.focusTarget();
      this.thread();
      if (!target) return;
      const element =
        target === 'reply-notice'
          ? this.host.querySelector<HTMLElement>('.reply-notice')
          : target === 'reply' || target === 'note'
            ? this.host.querySelector<HTMLTextAreaElement>(`.${target}-editor textarea`)
            : target === 'preview'
              ? this.host.querySelector<HTMLElement>('.preview-title')
              : [...this.host.querySelectorAll<HTMLElement>('[data-entry-id]')].find(
                  entry => entry.dataset['entryId'] === target,
                );
      if (element) {
        element.focus();
        if (target === 'reply-notice') element.scrollIntoView?.({ block: 'nearest' });
        this.focusTarget.set('');
      }
    });
    afterRenderEffect(() => {
      if (!this.spamming() && !this.trashConsent() && !this.leaving()) return;
      this.host.ownerDocument.defaultView?.setTimeout(() => {
        this.host.querySelector<HTMLButtonElement>('dialog[open] footer button')?.focus();
      }, 0);
    });
    inject(DestroyRef).onDestroy(() => {
      label.set(null);
      this.conversationVersion++;
    });
  }

  protected staffName(person: ContactStaff | null | undefined): string {
    const label = person?.label?.trim();
    return label !== undefined && label !== ''
      ? label
      : this.transloco.translate(
          person ? 'admin.contact.team.unnamed' : 'admin.contact.team.unknown',
          { id: person?.id.slice(0, 8) },
        );
  }

  protected eventKey(entry: ContactConversationItem): string {
    if (entry.kind === 'trash' && entry.author === null) {
      return 'admin.contact.thread.event.automaticTrash';
    }
    return `admin.contact.thread.event.${
      entry.kind === 'assignment'
        ? entry.assigned
          ? 'assigned'
          : 'unassigned'
        : entry.kind === 'trash' || entry.kind === 'restore'
          ? entry.kind
          : entry.status
    }`;
  }

  protected replyStatus(entry: ContactConversationItem): ContactReplyStatus {
    const status = entry.status;
    return status && status in REPLY_TONES ? (status as ContactReplyStatus) : 'unknown';
  }

  /** Reads the newest entries, or those before one that is on the screen; an entry is there once, by its key. */
  protected async loadConversation(before?: string, id = this.id()): Promise<void> {
    const version = ++this.conversationVersion;
    this.threadLoading.set(true);
    this.threadError.set(false);
    try {
      const result = await firstValueFrom(this.api.conversation(id, before));
      if (id !== this.id() || version !== this.conversationVersion) return;
      const known = new Set(result.items.map(conversationEntryKey));
      this.thread.set(
        before === undefined
          ? result.items
          : [
              ...result.items,
              ...this.thread().filter(entry => !known.has(conversationEntryKey(entry))),
            ],
      );
      this.earlier.set(result.pages > 1);
    } catch {
      if (id === this.id() && version === this.conversationVersion) this.threadError.set(true);
    } finally {
      if (version === this.conversationVersion) this.threadLoading.set(false);
    }
  }

  protected switchKind(kind: 'reply' | 'note'): void {
    this.kind.set(kind);
    this.focusTarget.set(kind);
  }

  protected copyReply(entry: ContactConversationItem): void {
    if (this.replyUnknown() || this.replyBusy()) return;
    this.replyText.set(entry.answer ?? '');
    this.quote.set(entry.quoted ?? false);
    this.replyId.set('');
    this.replyConflict.set(false);
    this.replyError.set('');
    this.switchKind('reply');
  }

  protected async chooseAssignee(value: string): Promise<void> {
    const item = this.item();
    if (!item || this.readOnly() || this.assigning() || !this.session.can(CONTACT_ACTIONS.status))
      return;
    this.assigning.set(true);
    this.assignError.set(false);
    try {
      const updated = await firstValueFrom(
        adminMutation(this.api.assign(item.id, value || null), 'outcome'),
      );
      if (item.id !== this.id()) return;
      this.request.set(updated);
      this.toasts.show(
        this.transloco.translate(
          updated.assignee ? 'admin.contact.team.assignedTo' : 'admin.contact.team.unassignedDone',
          { name: this.staffName(updated.assignee) },
        ),
        { kind: 'success' },
      );
      void this.loadConversation();
    } catch {
      if (item.id === this.id()) {
        this.assignError.set(true);
        this.assigneeSelect()?.value.set(item.assignee?.id ?? '');
      }
    } finally {
      this.assigning.set(false);
    }
  }

  private async acknowledge(
    id: string,
    openedFrom: ContactRequestWorkStatus,
    seenAt: string,
  ): Promise<void> {
    this.busy.set(true);
    try {
      const updated = await firstValueFrom(
        adminMutation(
          this.api.setStatus(id, openedFrom === 'done' ? 'done' : 'read', { openedFrom, seenAt }),
          'outcome',
        ),
      );
      this.api.invalidate();
      void this.badges.refresh(true);
      if (id !== this.id() || this.item()?.replyUpdatedAt !== seenAt) return;
      this.request.set(updated);
      this.newer.set(
        updated.replyUpdatedAt !== seenAt &&
          (updated.unreadReply === true || updated.replyWarning === true),
      );
    } catch {
      // Keep the persisted marker visible. Reopening the request can try again.
    } finally {
      this.busy.set(false);
    }
  }

  protected async setStatus(status: ContactRequestWorkStatus): Promise<void> {
    const item = this.item();
    if (!item || this.readOnly() || this.busy() || !this.session.can(CONTACT_ACTIONS.status))
      return;
    const previous = item.status;
    const seenAt = item.unreadReply
      ? this.displayedRevision
      : item.replyWarning
        ? item.replyUpdatedAt
        : null;
    const params = this.inboxParams();
    this.busy.set(true);
    try {
      const updated = await firstValueFrom(
        adminMutation(this.api.setStatus(item.id, status, { seenAt }), 'outcome'),
      );
      if (item.id !== this.id()) return;
      if (status === 'new') this.pendingRevision = null;
      this.request.set(updated);
      this.sentNotDone.set(false);
      this.api.invalidate();
      void this.badges.refresh(true);
      this.newer.set(
        status !== 'new' &&
          updated.replyUpdatedAt !== item.replyUpdatedAt &&
          (updated.unreadReply === true || updated.replyWarning === true),
      );
      if (this.newer()) {
        await this.loadConversation();
        return;
      }
      if (status === 'done' || status === 'new') {
        // Both drafts are retained until navigation's existing leave guard has resolved.
        const navigated = await this.router.navigate(['/contact/requests'], {
          queryParams: params,
        });
        if (navigated && status === 'done' && previous !== 'spam' && previous !== 'trash') {
          this.toasts.show(this.transloco.translate('admin.contact.toast.done'), {
            kind: 'success',
            duration: 8000,
            action: {
              label: this.transloco.translate('admin.contact.undo'),
              run: async () => {
                try {
                  await firstValueFrom(
                    adminMutation(this.api.setStatus(item.id, previous), 'outcome'),
                  );
                  this.api.invalidate();
                  await this.badges.refresh(true);
                } catch {
                  this.toast('admin.contact.toast.failed', 'error');
                }
              },
            },
          });
        } else if (navigated) this.toast('admin.contact.toast.new');
      } else {
        this.toast('admin.contact.toast.read');
        void this.loadConversation();
      }
    } catch (error: unknown) {
      if (item.id === this.id() && !this.sentNotDone()) this.failureToast(error);
    } finally {
      this.busy.set(false);
    }
  }

  protected reopen(): void {
    void this.setStatus('read');
  }
  protected markNew(): void {
    void this.setStatus('new');
  }

  protected markDone(): void {
    void this.setStatus('done');
  }

  protected async changeTrash(): Promise<void> {
    const item = this.item();
    const action = this.trashConsent();
    if (!item || !action || this.busy() || !this.trashActions().includes(action)) return;
    this.busy.set(true);
    try {
      if (action === 'purge') {
        await firstValueFrom(adminMutation(this.api.remove(item.id), 'outcome'));
        this.replyText.set(this.initialReplyText);
        this.noteText.set('');
        await this.router.navigate(['/contact/requests'], {
          queryParams: this.inboxParams(),
        });
      } else {
        const updated = await firstValueFrom(
          action === 'move'
            ? adminMutation(this.api.trash(item.id), 'outcome')
            : adminMutation(this.api.restore(item.id), 'outcome'),
        );
        if (item.id !== this.id()) return;
        this.request.set(updated);
        void this.loadConversation();
      }
      this.toasts.show(
        this.transloco.translate<string>(
          `admin.trash.${action === 'move' ? 'moved' : action === 'restore' ? 'restored' : 'purged'}`,
          { title: item.name },
        ),
        { kind: 'success' },
      );
      this.api.invalidate();
      void this.badges.refresh(true);
      this.trashConsent.set(null);
    } catch (error: unknown) {
      if (item.id === this.id()) this.failureToast(error, false);
    } finally {
      this.busy.set(false);
    }
  }

  protected async change(action: 'spam' | 'release'): Promise<void> {
    const item = this.item();
    const permission = action === 'spam' ? CONTACT_ACTIONS.status : CONTACT_ACTIONS[action];
    if (!item || this.readOnly() || this.busy() || !this.session.can(permission)) return;
    this.busy.set(true);
    try {
      const updated = await firstValueFrom(
        action === 'spam'
          ? adminMutation(this.api.markSpam(item.id), 'outcome')
          : adminMutation(this.api.release(item.id), 'outcome'),
      );
      if (item.id !== this.id()) return;
      this.request.set(updated);
      void this.loadConversation();
      this.toast(`admin.contact.toast.${action === 'spam' ? 'spam' : 'released'}`);
      this.api.invalidate();
      void this.badges.refresh(true);
    } catch (error: unknown) {
      this.failureToast(error, action === 'release');
    } finally {
      this.busy.set(false);
      this.spamming.set(false);
    }
  }

  private draft(): string {
    return JSON.stringify([this.replyText(), this.quote()]);
  }

  protected async previewReply(): Promise<void> {
    if (this.readOnly() || this.previewBusy() || this.replyInvalid()) return;
    const id = this.id();
    const draft = this.draft();
    this.previewBusy.set(true);
    this.previewError.set(false);
    try {
      const preview = await firstValueFrom(
        adminMutation(
          this.repliesApi.preview(id, {
            id: this.replyId() || globalThis.crypto.randomUUID(),
            message: this.replyText(),
            quote: this.quote(),
          }),
          'outcome',
        ),
      );
      if (id !== this.id()) return;
      this.preview.set(preview);
      this.previewDraft.set(draft);
      if (!this.host.ownerDocument.defaultView?.matchMedia?.('(min-width: 1024px)').matches)
        this.focusTarget.set('preview');
    } catch {
      if (id === this.id()) this.previewError.set(true);
    } finally {
      this.previewBusy.set(false);
    }
  }

  protected async sendReply(done = false): Promise<void> {
    if (
      this.readOnly() ||
      this.replyBusy() ||
      this.replyInvalid() ||
      this.sentNotDone() ||
      this.replyConflict() ||
      (done && !this.session.can(CONTACT_ACTIONS.status)) ||
      !this.session.can(CONTACT_ACTIONS.reply) ||
      this.item()?.status === 'spam'
    )
      return;
    const id = this.id();
    if (!this.replyId()) this.replyId.set(globalThis.crypto.randomUUID());
    const clientId = this.replyId();
    this.replyBusy.set(true);
    this.replyError.set('');
    try {
      const sent = await firstValueFrom(
        adminMutation(
          this.repliesApi.send(id, {
            id: clientId,
            message: this.replyText(),
            quote: this.quote(),
          }),
          'outcome',
        ),
      );
      if (id !== this.id()) return;
      const item = this.item();
      if (item) this.request.set({ ...item, lastReply: sent });
      this.replyUnknown.set(false);
      this.replyId.set('');
      this.replyText.set(this.initialReplyText);
      this.preview.set(null);
      this.announced.set('admin.contact.replies.sent');
      if (!done) this.toast('admin.contact.replies.sent');
      await this.loadConversation();
      this.focusTarget.set(conversationEntryKey({ id: sent.id, kind: 'reply' }));
      if (done) {
        this.sentNotDone.set(true);
        // The send is finished before the state step: neither a retry nor Undo sends mail.
        this.replyBusy.set(false);
        await this.setStatus('done');
      }
    } catch (error: unknown) {
      if (id !== this.id()) return;
      if (!this.sentNotDone()) {
        const failure = toApiError(error);
        if (failure.status === 0 || failure.status >= 500) {
          this.replyUnknown.set(true);
          void this.loadConversation();
        } else if (failure.status === 409) {
          this.replyUnknown.set(true);
          this.replyConflict.set(true);
          void this.loadConversation();
        } else {
          this.replyUnknown.set(false);
          this.replyId.set('');
          if (failure.code === 'contact_spam') this.request.reload();
          this.replyError.set(
            failure.status === 429
              ? 'admin.contact.toast.busy'
              : failure.code === 'contact_spam'
                ? 'admin.contact.spamNote'
                : 'admin.contact.replies.error',
          );
        }
        this.focusTarget.set(this.replyConflict() ? 'reply-notice' : 'reply');
      }
    } finally {
      this.replyBusy.set(false);
    }
  }

  protected async saveNote(): Promise<void> {
    this.saveFailure.clear();
    if (
      this.readOnly() ||
      this.noteBusy() ||
      !this.noteText().trim() ||
      this.noteText().length > 5000 ||
      !this.session.can(CONTACT_ACTIONS.reply)
    )
      return;
    const id = this.id();
    if (!this.noteId()) this.noteId.set(globalThis.crypto.randomUUID());
    this.noteBusy.set(true);
    this.noteError.set(false);
    try {
      const note = await firstValueFrom(
        adminMutation(this.api.addNote(id, { id: this.noteId(), message: this.noteText() }), {
          failure: this.saveFailure,
          retry: () => this.saveNote(),
        }),
      );
      if (id !== this.id()) return;
      this.noteText.set('');
      this.noteId.set('');
      this.toast('admin.contact.team.noteSaved');
      await this.loadConversation();
      this.focusTarget.set(conversationEntryKey({ id: note.id, kind: 'note' }));
    } catch (error: unknown) {
      if (this.saveFailure.capture(error, () => this.saveNote())) return;
      if (id === this.id()) {
        this.noteError.set(true);
        this.focusTarget.set('note');
      }
    } finally {
      this.noteBusy.set(false);
    }
  }

  public canLeave(): boolean | Promise<boolean> {
    if (this.replyBusy() || this.noteBusy()) return false;
    if (!this.noteText().trim() && this.replyText() === this.initialReplyText) return true;
    if (this.decideLeave) return false;
    this.leaving.set(true);
    return new Promise(resolve => {
      this.decideLeave = resolve;
    });
  }

  protected answerLeave(leave: boolean): void {
    if (leave) {
      this.replyText.set(this.initialReplyText);
      this.noteText.set('');
    }
    this.decideLeave?.(leave);
    this.decideLeave = null;
    this.leaving.set(false);
  }

  protected unload(event: BeforeUnloadEvent): void {
    if (
      this.replyBusy() ||
      this.noteBusy() ||
      this.noteText().trim() ||
      this.replyText() !== this.initialReplyText
    )
      event.preventDefault();
  }

  protected retry(): void {
    this.requestError.set(null);
    this.request.reload();
  }
  private failureToast(error: unknown, queue = false): void {
    const failure = toApiError(error);
    if (failure.status === 404 || failure.status === 409) {
      this.toasts.show(this.transloco.translate('admin.contact.toast.changed'), {
        kind: 'warning',
      });
      this.request.reload();
      return;
    }
    const locale = this.lang() ?? 'en';
    const duration = formatDuration(
      failure.retryAfter ?? 60,
      isKnownLocale(locale) ? locale : 'en',
      'wait',
    );
    this.toasts.show(
      this.transloco.translate(
        failure.status === 429
          ? queue
            ? 'admin.contact.toast.busy'
            : 'admin.contact.toast.rateLimit'
          : 'admin.contact.toast.failed',
        { duration },
      ),
      { kind: 'error' },
    );
  }

  private toast(key: string, kind: 'success' | 'error' = 'success'): void {
    this.toasts.show(this.transloco.translate(key), { kind });
  }
}
