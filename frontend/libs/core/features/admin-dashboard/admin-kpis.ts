import { NgComponentOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { AdminDashboardApi, ModuleState, OutboxApi } from '@basic/api';
import { Skeleton } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { blogModule } from '@basic/contexts/blog/metadata';
import { AdminLanguage } from '@basic/features/admin-language';
import { TranslocoPipe } from '@jsverse/transloco';

import { AdminHealthCard } from './admin-health-card';
import { AdminKpiTile } from './admin-kpi-tile';
import { AdminMailTile } from './admin-mail-tile/admin-mail-tile';
import { AdminRecentCard } from './admin-recent-card';
import { DashboardTiles, injectProblem } from './dashboard-tile';
import {
  contentGroups,
  contentTargets,
  KPI,
  mailGroups,
  mediaGroups,
  outboxGroups,
} from './kpi-data';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminHealthCard,
    AdminKpiTile,
    AdminMailTile,
    AdminRecentCard,
    NgComponentOutlet,
    Skeleton,
    TranslocoPipe,
  ],
  selector: 'bx-admin-kpis',
  styleUrl: './admin-kpis.scss',
  templateUrl: './admin-kpis.html',
})
export class AdminKpis {
  private readonly session = inject(AdminSession);
  private readonly language = inject(AdminLanguage);
  private readonly summaries = inject(AdminDashboardApi);
  private readonly outbox = inject(OutboxApi);
  private readonly problem = injectProblem();
  private readonly tiles = inject(DashboardTiles);
  protected readonly activity = this.tiles.activity;
  protected readonly messages = computed(() =>
    this.tiles.visible().filter(tile => tile.slot === 'messages'),
  );
  protected readonly overviews = computed(() =>
    this.tiles.visible().filter(tile => tile.slot === 'overview'),
  );
  protected readonly mailTile = computed(() =>
    this.tiles.visible().find(tile => tile.slot === 'mail'),
  );
  protected readonly mailAvailable = this.tiles.mailAvailable;

  protected readonly canContent = computed(() => this.session.can(KPI.content.permission));
  protected readonly canOutbox = computed(() => this.session.can(KPI.outbox.permission));
  protected readonly canMedia = computed(() => this.session.can(KPI.media.permission));
  protected readonly canMail = computed(() => this.session.can(KPI.mail.permission));
  /** The system status belongs to the settings, which only administrators open. */
  protected readonly canHealth = computed(() => this.session.can('settings.identity.read'));

  protected readonly content = rxResource({
    params: () =>
      this.canContent()
        ? { locale: this.session.me()?.contentModel === 'v4' ? this.language.locale() : undefined }
        : undefined,
    stream: ({ params }) => this.summaries.content(params.locale),
  });
  protected readonly media = rxResource({
    params: () => (this.canMedia() ? true : undefined),
    stream: () => this.summaries.media(),
  });
  protected readonly failedMail = rxResource({
    params: () => (this.canOutbox() ? true : undefined),
    stream: () => this.outbox.list({ sending: 'failed', limit: 1 }),
  });

  private readonly contentTargets = computed(() =>
    contentTargets(this.session.me()?.contentModel ?? 'v3'),
  );
  private readonly modules = inject(ModuleState);
  private readonly showPosts = computed(
    () => this.session.me()?.contentModel !== 'v4' || this.modules.active(blogModule.id),
  );
  protected readonly mailPlaceholder = mailGroups(undefined, null);
  protected readonly contentGroups = computed(() =>
    contentGroups(
      this.content.hasValue() ? this.content.value() : undefined,
      this.contentTargets(),
    ).filter(group => group.id !== 'posts' || this.showPosts()),
  );
  protected readonly contentNote = computed(() =>
    this.content.hasValue() && this.content.value().truncated
      ? 'admin.dashboard.kpi.content.truncated'
      : null,
  );
  protected readonly outboxGroups = computed(() =>
    outboxGroups(this.failedMail.hasValue() ? this.failedMail.value() : undefined),
  );
  protected readonly mediaGroups = computed(() =>
    mediaGroups(this.media.hasValue() ? this.media.value() : undefined),
  );

  protected readonly recentContent = computed(() =>
    this.canContent()
      ? this.content.hasValue()
        ? this.content
            .value()
            .recent.filter(item => item.kind !== 'post' || this.showPosts())
            .map(item => ({
              ...item,
              commands: this.contentTargets().recent(item.id),
            }))
        : []
      : null,
  );
  protected readonly recentMedia = computed(() =>
    this.canMedia() ? (this.media.hasValue() ? this.media.value().recent : []) : null,
  );
  protected readonly canRecent = computed(
    () => this.activity() !== null || this.canContent() || this.canMedia(),
  );
  protected readonly recentLoading = computed(() => {
    const activity = this.activity();
    return (
      (activity !== null && activity.isLoading() && activity.entries().length === 0) ||
      (this.content.isLoading() && !this.content.hasValue()) ||
      (this.media.isLoading() && !this.media.hasValue())
    );
  });
  protected readonly recentProblem = computed(() =>
    this.problem(this.activity()?.error() ?? this.content.error() ?? this.media.error()),
  );

  protected readonly contentProblem = computed(() => this.problem(this.content.error()));
  protected readonly mediaProblem = computed(() => this.problem(this.media.error()));
  protected readonly outboxProblem = computed(() => this.problem(this.failedMail.error()));

  protected reloadRecent(): void {
    this.activity()?.reload();
    if (this.canContent()) this.content.reload();
    if (this.canMedia()) this.media.reload();
  }
}
