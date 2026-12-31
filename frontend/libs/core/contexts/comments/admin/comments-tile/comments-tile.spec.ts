import { FAKE_ADMIN } from '@basic/api/fake';

import { answer, render, sent } from '../../../../features/admin-dashboard/dashboard-testing';
import { find } from '../../../../testing/dom';

afterEach(() => localStorage.clear());

it('loads pending counts only on v4 and links to the two moderation views', async () => {
  const root = await render({
    ...FAKE_ADMIN,
    contentModel: 'v4',
    modules: ['comments'],
    permissions: ['comments.read', 'blog.read'],
  });
  const requests = sent('/api/admin/comments');
  expect(requests).toHaveLength(1);
  expect(requests[0]?.request.params.toString()).toBe('view=pending&pageSize=1');
  await answer(requests[0], { counts: { pending: 3, approved: 5 } });
  expect(find(root, 'a[href="/comments?view=pending"]').textContent?.trim()).toBe('3');
  expect(find(root, 'a[href="/comments?view=approved"]').textContent?.trim()).toBe('5');
});

it.each([
  { contentModel: 'v3', modules: ['comments'], permissions: ['comments.read', 'blog.read'] },
  { contentModel: 'v4', modules: [], permissions: ['comments.read', 'blog.read'] },
  { contentModel: 'v4', modules: ['comments'], permissions: ['blog.read'] },
  { contentModel: 'v4', modules: ['comments'], permissions: ['comments.read'] },
] as const)('skips moderation for %j', async ({ contentModel, modules, permissions }) => {
  const root = await render({
    ...FAKE_ADMIN,
    contentModel: contentModel === 'v4' ? contentModel : undefined,
    modules: [...modules],
    permissions: [...permissions],
  });
  expect(root.querySelector('bx-comments-tile')).toBeNull();
  expect(sent('/api/admin/comments')).toHaveLength(0);
});
