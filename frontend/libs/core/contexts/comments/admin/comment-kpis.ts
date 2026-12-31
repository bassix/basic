import { type KpiGroup } from '../../../features/admin-dashboard/kpi-data';

/** Reuses the moderation counts; no comment content enters the dashboard. */
export function commentGroups(counts: Readonly<Record<string, number>>): readonly KpiGroup[] {
  return [
    {
      id: 'comments',
      stats: ['pending', 'approved'].map(view => ({
        id: view,
        label: 'admin.comments.status.' + view,
        value: counts[view] ?? 0,
        alert: view === 'pending' && (counts[view] ?? 0) > 0,
        link: { commands: ['/comments'], query: { view } },
      })),
    },
  ];
}
