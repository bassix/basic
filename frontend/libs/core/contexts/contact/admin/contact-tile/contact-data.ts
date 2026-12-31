import type { KpiEntry, KpiGroup } from '../../../../features/admin-dashboard/kpi-data';
import { type ContactRequestPage, contactTopic } from '../../api';

/** The date `days` before `now` as `YYYY-MM-DD` (UTC), the format the inbox filter `from` takes. */
export function daysAgo(now: Date, days: number): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * `counts` of the newest-requests read hold the total per status whatever the filter; `week` is the read of the
 * status `new` since `from` whose `total` is the third number.
 */
export function contactGroups(
  page: ContactRequestPage | undefined,
  week: ContactRequestPage | undefined,
  from: string,
): readonly KpiGroup[] {
  return [
    {
      id: 'contact',
      stats: [
        {
          id: 'new',
          label: 'admin.dashboard.kpi.contact.new',
          value: page?.counts.new ?? 0,
          link: { commands: ['/contact/requests'], query: { status: 'new' } },
        },
        {
          id: 'read',
          label: 'admin.dashboard.kpi.contact.read',
          value: page?.counts.read ?? 0,
          link: { commands: ['/contact/requests'], query: { status: 'read' } },
        },
        {
          id: 'week',
          label: 'admin.dashboard.kpi.contact.week',
          value: week?.total ?? 0,
          link: { commands: ['/contact/requests'], query: { status: 'new', from } },
        },
      ],
    },
  ];
}

/** Recent activity shows the time of the unread answer or the original request. */
export function contactEntries(page: ContactRequestPage, answer: string): readonly KpiEntry[] {
  return page.items.map(request => ({
    id: request.id,
    title: request.name,
    subtitle: request.unreadReply ? answer + ' · ' + contactTopic(request) : contactTopic(request),
    at: request.unreadReply ? (request.replyUpdatedAt ?? request.createdAt) : request.createdAt,
    commands: ['/contact/requests', request.id],
  }));
}
