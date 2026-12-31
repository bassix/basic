import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  type BadgeTone,
  Button,
  EmptyState,
  ErrorState,
  Pagination,
  Progress,
  Skeleton,
  Table,
  type TableColumn,
  TIMEZONE_READER,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type CampaignStatus, NewsletterCampaignsApi } from '@basic/contexts/newsletter/api';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import { formatNumber, formatTimestamp, isKnownLocale, LANGUAGE_NAMES } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { AdminListPreferences } from '../../../features/admin-layout/admin-list-preferences';
import {
  changeAdminListSize,
  contactCampaignListProfile,
  normalizeAdminListRoute,
} from '../../../features/admin-layout/admin-list-state';

export const CAMPAIGN_STATE_TONES: Record<CampaignStatus, BadgeTone> = {
  draft: 'warning',
  scheduled: 'info',
  sending: 'info',
  paused: 'warning',
  sent: 'success',
  cancelled: 'neutral',
};

/** Campaign summaries; recipient data is visible only with the sending permission. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminPageActions,
    Button,
    EmptyState,
    ErrorState,
    Pagination,
    Progress,
    Skeleton,
    Table,
    TranslocoPipe,
  ],
  selector: 'bx-admin-newsletter-campaigns',
  styleUrl: './newsletter-campaigns.scss',
  templateUrl: './newsletter-campaigns.html',
})
export class AdminNewsletterCampaigns {
  protected readonly profile = contactCampaignListProfile(25);
  private readonly pagingNames = { page: 'page', size: 'size' };
  private readonly preferences = inject(AdminListPreferences);
  private readonly api = inject(NewsletterCampaignsApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$, {
    initialValue: this.transloco.getActiveLang(),
  });
  private readonly timezone = inject(TIMEZONE_READER);
  private readonly locale = computed(() => {
    const lang = this.lang();
    return isKnownLocale(lang) ? lang : 'en';
  });
  protected readonly session = inject(AdminSession);
  protected readonly context = toSignal(this.route.queryParams, {
    requireSync: true,
  });
  protected readonly paging = computed(() =>
    normalizeAdminListRoute(
      this.context(),
      this.pagingNames,
      this.profile,
      this.preferences.read(this.session.me()?.id, 'newsletter-campaigns', this.profile),
    ),
  );
  protected readonly campaigns = rxResource({
    params: () => (this.paging().needsCanonicalization ? undefined : this.paging().state),
    stream: ({ params }) => this.api.list(params.page, params.size),
  });
  protected readonly pageState = computed(() =>
    this.campaigns.isLoading() || this.paging().needsCanonicalization
      ? 'loading'
      : this.campaigns.error()
        ? 'error'
        : this.campaigns.hasValue()
          ? 'success'
          : 'error',
  );
  private readonly syncPaging = effect(() => {
    const resolved = this.paging();
    if (resolved.needsCanonicalization) {
      this.navigateQuery(resolved.queryParams, true);
      return;
    }
    this.preferences.write(
      this.session.me()?.id,
      'newsletter-campaigns',
      this.profile,
      resolved.state.size,
    );
    if (this.pageState() !== 'success' || !this.campaigns.hasValue()) return;
    const result = this.campaigns.value();
    const last = Math.max(1, result.pages);
    if (result.page === resolved.state.page && resolved.state.page > last) {
      this.navigateQuery({ ...resolved.queryParams, page: last }, true);
    }
  });

  protected resize(size: number): void {
    this.navigateQuery(
      changeAdminListSize(this.paging().queryParams, this.pagingNames, this.profile, size),
    );
  }

  private navigateQuery(queryParams: Readonly<Record<string, unknown>>, replaceUrl = false): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      preserveFragment: true,
      replaceUrl,
    });
  }
  protected readonly columns = computed<TableColumn[]>(() => [
    { key: 'name', label: this.text('name'), detailKey: 'subject' },
    { key: 'languages', label: this.text('languages'), mutedKey: 'noText' },
    {
      key: 'state',
      label: this.text('status'),
      type: 'badge',
      toneKey: 'tone',
    },
    { key: 'date', label: this.text('when'), type: 'date' },
    ...(this.session.can('newsletter.campaigns.send')
      ? [{ key: 'recipients', label: this.text('progress'), wide: true }]
      : []),
  ]);
  protected readonly rows = computed(() => {
    if (!this.campaigns.hasValue()) return [];
    return this.campaigns.value().items.map(row => {
      const phase =
        row.status === 'scheduled'
          ? 'scheduled'
          : row.status === 'sent'
            ? 'sent'
            : row.status === 'sending' || row.status === 'paused'
              ? 'started'
              : 'changed';
      const date =
        (phase === 'scheduled'
          ? row.scheduledAt
          : phase === 'sent'
            ? row.finishedAt
            : phase === 'started'
              ? row.startedAt
              : row.updatedAt) ?? row.updatedAt;
      const sending = this.session.can('newsletter.campaigns.send');
      const accepted = sending ? (row.counters?.accepted ?? 0) : 0;
      const selected = sending ? (row.counters?.selected ?? 0) : 0;
      const recipients = !sending
        ? ''
        : row.status === 'draft'
          ? this.text('notScheduled')
          : row.status === 'scheduled'
            ? this.transloco.translate<string>(
                'admin.campaign.list.expected.' +
                  new Intl.PluralRules(this.locale()).select(row.expectedRecipients ?? 0),
                { count: formatNumber(row.expectedRecipients ?? 0, this.locale()) },
              )
            : row.counters
              ? this.transloco.translate<string>(
                  'admin.campaign.list.sentOf.' +
                    new Intl.PluralRules(this.locale()).select(selected),
                  {
                    accepted: formatNumber(accepted, this.locale()),
                    selected: formatNumber(selected, this.locale()),
                  },
                )
              : this.text('noRecipients');
      return {
        id: row.id,
        name: row.name,
        subject: row.subject || this.text('noSubject'),
        href: '/newsletter/campaigns/' + row.id,
        languages:
          row.languages
            .map(lang => (isKnownLocale(lang) ? LANGUAGE_NAMES[lang] : lang))
            .join(', ') || this.text('noText'),
        noText: Number(!row.languages.length),
        state: this.transloco.translate<string>('admin.campaign.statusLabel.' + row.status),
        tone: CAMPAIGN_STATE_TONES[row.status],
        date,
        datePhase: this.transloco
          .translate<string>('admin.campaign.list.' + phase, { date: '' })
          .trim(),
        dateText: formatTimestamp(date, this.locale(), 'datetime', this.timezone()),
        recipients,
        accepted,
        selected,
        progressing: Number(
          sending && selected > 0 && (row.status === 'sending' || row.status === 'paused'),
        ),
      };
    });
  });

  protected text(key: string): string {
    this.lang();
    return this.transloco.translate('admin.campaign.list.' + key);
  }
  protected count(): string {
    return formatNumber(
      this.campaigns.hasValue() ? this.campaigns.value().total : 0,
      this.locale(),
    );
  }
  protected create(): void {
    void this.router.navigate(['/newsletter/campaigns', 'new'], {
      queryParams: this.context(),
      preserveFragment: true,
    });
  }
}
