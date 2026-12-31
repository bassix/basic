import { commentGroups } from '@basic/contexts/comments/kpi';

it('links pending and approved counts to their views and marks only pending work as an alert', () => {
  const groups = commentGroups({ pending: 3, approved: 18, spam: 2, trash: 1 });
  expect(groups[0]?.stats).toEqual([
    {
      id: 'pending',
      label: 'admin.comments.status.pending',
      value: 3,
      alert: true,
      link: { commands: ['/comments'], query: { view: 'pending' } },
    },
    {
      id: 'approved',
      label: 'admin.comments.status.approved',
      value: 18,
      alert: false,
      link: { commands: ['/comments'], query: { view: 'approved' } },
    },
  ]);
  expect(commentGroups({})[0]?.stats.map(row => [row.value, row.alert])).toEqual([
    [0, false],
    [0, false],
  ]);
});
