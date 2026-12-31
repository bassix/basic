import { DOCUMENT, Location, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  InjectionToken,
  inject,
  input,
  linkedSignal,
  model,
  output,
  signal,
} from '@angular/core';
import { rxResource, takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { toApiError } from '@basic/api';
import {
  ActionBar,
  Alert,
  Badge,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  FormFieldWrapper,
  IconButton,
  Pagination,
  type PaginationChange,
  RateLimitNotice,
  SearchField,
  Select,
  Skeleton,
  Table,
  type TableColumn,
  ToastService,
} from '@basic/components';
import { addressParts, failureReason, SENDING_TONES } from '@basic/contexts/email';
import { formatNumber, formatTimestamp } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, Subject, take, takeUntil } from 'rxjs';

import { injectLocale } from '../../../../components/format/locale';
import { TIMEZONE_READER } from '../../../../components/format/timezone';
import { AdminHint } from '../../../../features/admin-layout/admin-hint';
import { AdminListPreferences } from '../../../../features/admin-layout/admin-list-preferences';
import {
  adminListPageSize,
  contactCampaignListProfile,
  resolveAdminListState,
} from '../../../../features/admin-layout/admin-list-state';
import { adminMutation } from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import {
  type ActiveFilter,
  ActiveFilters,
} from '../../../../features/admin-layout/list-toolbar/active-filters/active-filters';
import {
  choiceChip,
  searchChip,
} from '../../../../features/admin-layout/list-toolbar/active-filters/filter-chips';
import { ListFilters } from '../../../../features/admin-layout/list-toolbar/list-filters/list-filters';
import {
  type CampaignRecipientEntry,
  type CampaignRecipientReport,
  type CampaignRecipientSending,
  CampaignRecipientsApi,
} from '../../api/campaign-recipients';

import {
  INSPECTION_STATE,
  type RecipientReturnState,
  recipientReturnState,
} from './campaign-recipients-history';

/** The style guide renders the same templates at natural height, outside a modal. */
export const CAMPAIGN_RECIPIENTS_STAGE = new InjectionToken<boolean>('Campaign recipients stage', {
  factory: () => false,
});
const PROFILE = contactCampaignListProfile(25);
const SENDING = ['waiting', 'sending', 'sent', 'failed', 'unknown', 'cancelled'] as const;
const REPORTS = ['', 'any', 'none', 'bounced', 'policy', 'delayed'] as const;

interface RecipientState {
  readonly page: number;
  readonly size: number;
  readonly search: string;
  readonly sending: CampaignRecipientSending | '';
  readonly report: CampaignRecipientReport;
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    ActionBar,
    ActiveFilters,
    AdminHint,
    Alert,
    Badge,
    Button,
    Dialog,
    EmptyState,
    ErrorState,
    FormFieldWrapper,
    IconButton,
    ListFilters,
    Pagination,
    RateLimitNotice,
    SearchField,
    Select,
    Skeleton,
    Table,
    TranslocoPipe,
  ],
  selector: 'bx-campaign-recipients',
  templateUrl: './campaign-recipients.html',
  styleUrl: './campaign-recipients.scss',
})
export class CampaignRecipients {
  public readonly entry = input.required<CampaignRecipientEntry>();
  public readonly campaignId = input.required<string>();
  public readonly campaignName = input.required<string>();
  public readonly aggregate = input<
    Readonly<Record<'selected' | 'accepted' | 'failed' | 'skipped', number>>
  >({ selected: 0, accepted: 0, failed: 0, skipped: 0 });
  public readonly sending = input<CampaignRecipientSending | ''>('');
  public readonly open = model(false);
  public readonly changed = output<void>();
  public readonly closed = output<void>();
  protected readonly stage = inject(CAMPAIGN_RECIPIENTS_STAGE);
  private readonly api = inject(CampaignRecipientsApi);
  private readonly destroy = inject(DestroyRef);
  private readonly location = inject(Location);
  private readonly document = inject(DOCUMENT);
  private readonly preferences = inject(AdminListPreferences);
  private readonly text = inject(TranslocoService);
  private readonly locale = injectLocale();
  private readonly timeZone = inject(TIMEZONE_READER);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly translations = toSignal(this.text.events$);
  private readonly toast = inject(ToastService);
  protected readonly access = computed(() => this.api.access(this.entry(), this.campaignId()));
  private readonly inspectionAccess = computed(() => this.access(), {
    equal: (previous, current) =>
      previous.accountId === current.accountId &&
      previous.sessionKey === current.sessionKey &&
      previous.read === current.read &&
      previous.search === current.search &&
      previous.retry === current.retry,
  });
  protected readonly state = linkedSignal({
    source: () => ({
      open: this.open(),
      id: this.campaignId(),
      entry: this.entry(),
      access: this.inspectionAccess(),
      sending: this.sending(),
    }),
    computation: ({ access, sending }): RecipientState => ({
      ...resolveAdminListState(
        PROFILE,
        {},
        this.preferences.read(access.accountId, 'campaign-recipients', PROFILE),
      ),
      search: '',
      sending,
      report: '',
    }),
  });
  protected readonly draft = linkedSignal(() => {
    this.open();
    this.campaignId();
    this.entry();
    this.inspectionAccess();
    return '';
  });
  private readonly denied = linkedSignal(() => {
    this.inspectionAccess();
    this.open();
    this.campaignId();
    this.entry();
    return false;
  });
  private readonly serverSearch = linkedSignal(() => {
    this.inspectionAccess();
    this.open();
    this.campaignId();
    this.entry();
    return true;
  });
  protected readonly confirmation = linkedSignal(() => {
    this.open();
    this.campaignId();
    this.entry();
    return false;
  });
  protected readonly exporting = signal(false);
  protected readonly exportFailed = linkedSignal(() => {
    this.open();
    this.campaignId();
    this.entry();
    return false;
  });
  protected readonly exportable = computed(
    () =>
      !this.loading() &&
      !this.outOfRange() &&
      this.result()?.items.some(row => row.identity === 'subscriber' && Boolean(row.address)) ===
        true,
  );
  protected async exportCsv(): Promise<void> {
    if (!this.access().export || !this.exportable() || this.exporting()) return;
    this.exporting.set(true);
    this.exportFailed.set(false);
    const access = this.access();
    const query = {
      page: this.state().page,
      size: this.state().size,
      sending: this.state().sending,
      report: this.state().report,
      entry: this.entry(),
      campaignId: this.campaignId(),
      search: this.canSearch() ? this.state().search : '',
    };
    const current = (): boolean =>
      !this.destroy.destroyed &&
      this.open() &&
      this.campaignId() === query.campaignId &&
      this.entry() === query.entry &&
      this.access().accountId === access.accountId &&
      this.access().sessionKey === access.sessionKey;
    try {
      const blob = await firstValueFrom(
        this.api
          .exportCsv(query)
          .pipe(takeUntil(this.closeRequests), takeUntilDestroyed(this.destroy)),
      );
      if (!current()) return;
      if (!this.access().export) {
        this.exportFailed.set(true);
        return;
      }
      const view = this.document.defaultView;
      if (!view) throw new Error('Download requires a browser');
      const url = view.URL.createObjectURL(blob);
      try {
        const link = this.document.createElement('a');
        link.href = url;
        link.download = 'campaign-recipients.csv';
        link.click();
      } finally {
        view.URL.revokeObjectURL(url);
      }
    } catch {
      if (current()) this.exportFailed.set(true);
    } finally {
      this.exporting.set(false);
    }
  }
  protected readonly retrying = signal(false);
  protected readonly retryFailed = signal(false);
  protected readonly retryProblem = signal<ReturnType<typeof toApiError> | null>(null);
  protected readonly recovered = linkedSignal(() => {
    this.open();
    this.campaignId();
    this.entry();
    this.inspectionAccess();
    return false;
  });
  protected readonly sizes = PROFILE.options;
  protected readonly parts = addressParts;
  private readonly closeRequests = new Subject<void>();
  protected readonly recipients = rxResource({
    params: () =>
      this.open() && this.inspectionAccess().read && !this.denied()
        ? {
            authorization: this.inspectionAccess(),
            entry: this.entry(),
            campaignId: this.campaignId(),
            page: this.state().page,
            size: this.state().size,
            sending: this.state().sending,
            report: this.state().report,
            ...(this.inspectionAccess().search && this.serverSearch()
              ? { search: this.state().search }
              : {}),
          }
        : undefined,
    stream: ({ params }) => this.api.list(params).pipe(take(1), takeUntil(this.closeRequests)),
  });
  protected readonly loading = computed(
    () =>
      this.recipients.isLoading() ||
      (!this.recipients.error() &&
        this.recipients.hasValue() &&
        this.recipients.value().loading === true),
  );
  protected readonly result = computed(() =>
    this.open() &&
    this.access().read &&
    !this.denied() &&
    !this.loading() &&
    !this.recipients.error() &&
    this.recipients.hasValue()
      ? this.recipients.value()
      : undefined,
  );
  private readonly rejected = signal<ReturnType<typeof toApiError> | null>(null);
  protected readonly problem = computed(() =>
    this.recipients.error()
      ? toApiError(this.recipients.error())
      : this.denied()
        ? this.rejected()
        : null,
  );
  protected readonly forbidden = computed(
    () => !this.access().read || this.denied() || this.problem()?.status === 403,
  );
  protected readonly footerState = computed(() =>
    this.loading() ? 'loading' : this.recipients.error() || this.outOfRange() ? 'error' : 'success',
  );
  protected readonly pages = computed(() =>
    Math.max(1, Math.ceil((this.result()?.total ?? 0) / this.state().size)),
  );
  protected readonly outOfRange = computed(
    () => Boolean(this.result()) && this.state().page > this.pages(),
  );
  protected readonly canSearch = computed(
    () => this.access().search && !this.denied() && this.serverSearch(),
  );
  protected readonly filtered = computed(() =>
    Boolean(this.state().search || this.state().sending || this.state().report),
  );
  protected readonly canRetry = computed(
    () => this.access().read && this.access().retry && this.result()?.retryAvailable === true,
  );
  protected readonly summary = computed(() => {
    const total = this.result()?.total;
    return total === undefined
      ? ''
      : this.t(`mail.recipients.${new Intl.PluralRules(this.locale()).select(total)}`, {
          count: this.number(total),
        }) +
          (this.recovered() && !this.outOfRange()
            ? ' ' +
              this.t('pagination.pageStatus', {
                page: this.number(this.state().page),
                pages: this.number(this.pages()),
              })
            : '');
  });
  protected readonly aggregateText = computed(() =>
    this.t(
      'mail.aggregate',
      Object.fromEntries(
        Object.entries(this.result()?.aggregate ?? this.aggregate()).map(([key, value]) => [
          key,
          this.number(value),
        ]),
      ),
    ),
  );
  protected readonly sendingOptions = computed(() => [
    { value: '', label: this.t('mail.campaignRecipients.allSending') },
    ...SENDING.map(value => ({ value, label: this.t(`mail.state.${value}`) })),
  ]);
  protected readonly reportOptions = computed(() =>
    REPORTS.map(value => ({
      value,
      label: this.t(
        value === ''
          ? 'mail.campaignRecipients.allReports'
          : value === 'any'
            ? 'mail.campaignRecipients.anyReport'
            : value === 'none'
              ? 'mail.campaignRecipients.noReport'
              : `mail.state.${value}`,
      ),
    })),
  );
  protected readonly columns = computed<readonly TableColumn[]>(() => [
    { key: 'recipient', label: this.t('mail.recipient'), wide: true },
    { key: 'sending', label: this.t('mail.sending') },
    { key: 'report', label: this.t('mail.delivery') },
    { key: 'reason', label: this.t('mail.campaignRecipients.reason'), wide: true },
  ]);
  protected readonly rows = computed(() => {
    // A page can repeat timestamps; table and cards share the same formatted values.
    const timestamps = new Map<string, string>();
    const timestamp = (iso: string | undefined): string => {
      if (!iso) return '';
      let label = timestamps.get(iso);
      if (label === undefined) {
        label = formatTimestamp(iso, this.locale(), 'datetime', this.timeZone());
        timestamps.set(iso, label);
      }
      return label;
    };
    return (this.result()?.items ?? []).map(row => {
      const visible = row.identity === 'subscriber';
      const sending = row.sending === 'sent' && row.sink ? 'sink' : row.sending;
      const report =
        row.report && ['bounced', 'policy', 'delayed'].includes(row.report.kind)
          ? (row.report.kind as 'bounced' | 'policy' | 'delayed')
          : null;
      const reason =
        row.reason || row.sending === 'failed' || row.sending === 'unknown'
          ? failureReason(row.reason)
          : null;
      return {
        id: row.id,
        recipient: visible
          ? (row.address ?? this.t('mail.campaignRecipients.unavailable'))
          : this.t(
              row.identity === 'internal'
                ? 'mail.recipientInternal'
                : row.identity === 'erased'
                  ? 'admin.campaign.failures.erased'
                  : 'admin.campaign.failures.subscriber',
            ),
        name: visible ? (row.name ?? '') : '',
        ...(visible && row.href && this.access().subscriberNavigation ? { href: row.href } : {}),
        sending: this.t(`mail.state.${sending}`),
        sendingTone: SENDING_TONES[sending],
        acceptedAt: row.acceptedAt ?? '',
        acceptedLabel: timestamp(row.acceptedAt),
        report: this.t(
          report
            ? `mail.state.${report}`
            : row.report
              ? 'mail.campaignRecipients.unavailable'
              : 'mail.campaignRecipients.noReport',
        ),
        reportTone: report ? SENDING_TONES[report] : '',
        reportAt: row.report?.at ?? '',
        reportLabel: timestamp(row.report?.at),
        reason: row.unavailable
          ? this.t('mail.campaignRecipients.unavailable')
          : reason
            ? this.t(reason.sentence, reason.params)
            : '',
        next: !row.unavailable && reason?.nextStep ? this.t(reason.nextStep) : '',
        attempts:
          row.sending === 'failed' || row.sending === 'unknown'
            ? row.attempts === undefined
              ? this.t('mail.campaignRecipients.unavailable')
              : this.t('mail.campaignRecipients.attempts', { count: this.number(row.attempts) })
            : '',
      };
    });
  });

  constructor() {
    // Capture before RouterLink handles an anchor whose permission changed before rendering.
    const host = this.host.nativeElement;
    const navigation = (event: Event): void => this.rememberNavigation(event);
    for (const type of ['click', 'auxclick']) {
      host.addEventListener(type, navigation, true);
      this.destroy.onDestroy(() => host.removeEventListener(type, navigation, true));
    }
    effect(() => {
      if (!this.open() || !this.access().read) this.closeRequests.next();
    });
    effect(() => {
      if (this.recipients.error() && toApiError(this.recipients.error()).status === 403) {
        this.rejected.set(toApiError(this.recipients.error()));
        this.denied.set(true);
        this.draft.set('');
        this.state.update(state => ({ ...state, search: '' }));
        this.clearReturnState();
      }
      if (this.result()?.canSearch === false) {
        this.serverSearch.set(false);
        this.draft.set('');
        if (this.state().search) this.state.update(state => ({ ...state, page: 1, search: '' }));
      }
      const marker = (this.location.getState() as Record<string, unknown> | null)?.[
        INSPECTION_STATE
      ];
      const saved = recipientReturnState(marker);
      if (
        !this.access().read ||
        (saved &&
          (saved.accountId !== this.access().accountId ||
            saved.sessionKey !== this.access().sessionKey))
      )
        this.clearReturnState();
      if (!this.open() || this.forbidden() || !this.access().retry) this.confirmation.set(false);
      if (this.outOfRange() && !this.recovered()) {
        this.recovered.set(true);
        this.state.update(state => ({ ...state, page: this.pages() }));
        this.scrollTop();
      }
    });
  }

  /** Parents use this after Back to load campaign context, then call restoreInspection. */
  public inspectionToRestore(): Pick<RecipientReturnState, 'entry' | 'campaignId'> | null {
    const saved = this.savedInspection();
    return saved ? { entry: saved.entry, campaignId: saved.campaignId } : null;
  }
  public restoreInspection(): boolean {
    const saved = this.savedInspection();
    if (saved?.entry !== this.entry() || saved.campaignId !== this.campaignId()) return false;
    this.open.set(true);
    this.recovered.set(false);
    this.state.set({
      page: saved.page,
      size: saved.size,
      search: saved.search ?? '',
      sending: saved.sending,
      report: saved.report,
    });
    this.draft.set(saved.search ?? '');
    return true;
  }
  private savedInspection(): RecipientReturnState | null {
    const state = this.location.getState() as Record<string, unknown> | null;
    const saved = recipientReturnState(state?.[INSPECTION_STATE]);
    if (!saved) return null;
    const access = this.api.access(saved.entry, saved.campaignId);
    return access.read &&
      access.accountId === saved.accountId &&
      access.sessionKey === saved.sessionKey &&
      (!saved.search || access.search)
      ? saved
      : null;
  }
  protected rememberNavigation(event: Event): void {
    const target = event.target;
    const element = this.document.defaultView?.Element;
    if (!element || !(target instanceof element)) return;
    const href = target.closest('a')?.getAttribute('href');
    if (href && !this.access().subscriberNavigation) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (
      !this.open() ||
      this.forbidden() ||
      !href ||
      !this.rows().some(row => row.href && this.location.prepareExternalUrl(row.href) === href)
    )
      return;
    const access = this.access();
    const marker = recipientReturnState({
      ...this.state(),
      entry: this.entry(),
      campaignId: this.campaignId(),
      accountId: access.accountId,
      sessionKey: access.sessionKey,
    });
    if (marker) this.writeReturnState(marker);
  }
  protected close(): void {
    this.clearReturnState();
    this.open.set(false);
  }
  private clearReturnState(): void {
    this.writeReturnState(null);
  }
  private writeReturnState(marker: RecipientReturnState | null): void {
    const current = this.location.getState();
    const state = current && typeof current === 'object' ? { ...current } : {};
    if (!marker && !(INSPECTION_STATE in state)) return;
    if (marker) Object.assign(state, { [INSPECTION_STATE]: marker });
    else delete (state as Record<string, unknown>)[INSPECTION_STATE];
    this.location.replaceState(this.location.path(true), '', state);
  }

  protected readonly activeFilters = computed<readonly ActiveFilter[]>(() => {
    const { search, sending, report } = this.state();
    return [
      ...searchChip('search', this.t('mail.campaignRecipients.search'), search),
      ...choiceChip('sending', this.t('mail.sending'), this.sendingOptions(), sending),
      ...choiceChip('report', this.t('mail.delivery'), this.reportOptions(), report),
    ];
  });
  protected clearFilter(key: string): void {
    if (key === 'search') this.draft.set('');
    this.transition({ [key]: '' });
  }
  protected search(value: string): void {
    if (this.canSearch() && value.length <= 120 && !/\p{C}/u.test(value))
      this.transition({ search: value.trim() });
  }
  protected filterSending(value: string): void {
    if (value === '' || SENDING.some(state => state === value))
      this.transition({ sending: value as CampaignRecipientSending | '' });
  }
  protected filterReport(value: string): void {
    if (REPORTS.some(report => report === value))
      this.transition({ report: value as CampaignRecipientReport });
  }
  protected reset(): void {
    this.draft.set('');
    this.transition({ search: '', sending: '', report: '' });
  }
  protected paginate(value: PaginationChange): void {
    const size = adminListPageSize(value.size, PROFILE);
    if (
      size === undefined ||
      !Number.isSafeInteger(value.page) ||
      value.page < 1 ||
      value.page > 999999
    )
      return;
    this.recovered.set(false);
    this.preferences.write(this.access().accountId, 'campaign-recipients', PROFILE, size);
    this.state.update(state => ({ ...state, size, page: state.size === size ? value.page : 1 }));
    this.scrollTop();
  }
  protected refresh(): void {
    this.recovered.set(false);
    this.recipients.reload();
  }
  private scrollTop(): void {
    this.host.nativeElement.querySelector('.body')?.scrollTo?.({ top: 0 });
  }
  private transition(
    changes: Partial<Pick<ReturnType<typeof this.state>, 'search' | 'sending' | 'report'>>,
  ): void {
    this.recovered.set(false);
    this.state.update(state => ({ ...state, ...changes, page: 1 }));
  }
  public askRetry(): void {
    if (this.canRetry()) {
      this.retryProblem.set(null);
      this.retryFailed.set(false);
      this.confirmation.set(true);
    }
  }
  protected async retry(): Promise<void> {
    if (!this.canRetry() || this.retrying()) return;
    this.retrying.set(true);
    this.retryFailed.set(false);
    this.retryProblem.set(null);
    const id = this.campaignId();
    const entry = this.entry();
    const account = this.access().accountId;
    const session = this.access().sessionKey;
    const current = (): boolean =>
      this.open() &&
      this.campaignId() === id &&
      this.entry() === entry &&
      this.access().accountId === account &&
      this.access().sessionKey === session &&
      this.access().retry;
    try {
      const result = await firstValueFrom(
        adminMutation(this.api.retryCampaign(entry, id), 'outcome'),
      );
      if (
        this.access().accountId !== account ||
        this.access().sessionKey !== session ||
        !this.api.access(entry, id).retry
      )
        return;
      this.changed.emit();
      if (current()) {
        this.confirmation.set(false);
        this.recipients.reload();
      }
      this.toast.show(
        this.t('admin.campaign.failures.retried', {
          restarted: this.number(result.restarted),
          skipped: this.number(result.skipped),
        }),
        { kind: 'success' },
      );
    } catch (error: unknown) {
      if (current()) {
        this.retryFailed.set(true);
        this.retryProblem.set(toApiError(error));
      }
    } finally {
      this.retrying.set(false);
    }
  }
  private number(value: number): string {
    return formatNumber(value, this.locale());
  }
  private t(key: string, params: Readonly<Record<string, string>> = {}): string {
    this.locale();
    this.translations();
    return this.text.translate<string>(key, params);
  }
}
