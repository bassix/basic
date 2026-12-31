import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { TranslocoPipe, translateSignal } from '@jsverse/transloco';

import { AdminKpiTile } from '../../../../features/admin-dashboard/admin-kpi-tile';
import { DashboardTiles, injectProblem } from '../../../../features/admin-dashboard/dashboard-tile';
import { ContactRequestsApi } from '../../api';

import { contactEntries, contactGroups, daysAgo } from './contact-data';

/** Maximum number of unread answers and new requests in recent activity. */
export const NEWEST_CONTACT_REQUESTS = 5;

/** The window of "new in 7 days". */
export const NEW_REQUEST_DAYS = 7;

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminKpiTile, TranslocoPipe],
  selector: 'bx-contact-tile',
  styleUrl: './contact-tile.scss',
  templateUrl: './contact-tile.html',
})
export class ContactTile {
  private readonly answer = translateSignal('admin.contact.incoming.newAnswer');
  private readonly problem = injectProblem();
  private readonly contacts = inject(ContactRequestsApi);
  private readonly from = daysAgo(new Date(), NEW_REQUEST_DAYS);
  protected readonly contact = rxResource({
    stream: () => this.contacts.list({ status: 'activity', limit: NEWEST_CONTACT_REQUESTS }),
  });
  protected readonly contactWeek = rxResource({
    stream: () => this.contacts.list({ status: 'new', from: this.from, limit: 1 }),
  });
  protected readonly contactGroups = computed(() =>
    this.contact.hasValue() && this.contactWeek.hasValue()
      ? contactGroups(this.contact.value(), this.contactWeek.value(), this.from)
      : contactGroups(undefined, undefined, this.from),
  );
  protected readonly contactEntries = computed(() =>
    this.contact.hasValue() ? contactEntries(this.contact.value(), this.answer()) : [],
  );
  protected readonly contactLoading = computed(
    () => this.contact.isLoading() || this.contactWeek.isLoading(),
  );
  protected readonly contactProblem = computed(() =>
    this.problem(this.contact.error() ?? this.contactWeek.error()),
  );
  protected reloadContact(): void {
    this.contact.reload();
    this.contactWeek.reload();
  }

  constructor() {
    const { activity } = inject(DashboardTiles);
    activity.set({
      heading: 'admin.dashboard.kpi.contact.title',
      empty: 'admin.dashboard.contact.empty',
      open: 'admin.dashboard.contact.open',
      route: '/contact/requests',
      entries: this.contactEntries,
      isLoading: this.contact.isLoading,
      error: this.contact.error,
      reload: () => this.contact.reload(),
    });
    inject(DestroyRef).onDestroy(() => activity.set(null));
  }
}
