import type { AdminModuleDescriptor } from '@basic/features/admin-layout/admin-modules';

import type { AdminComments } from './admin';

const readComments = 'comments.read';
const settings = {
  contentModel: 'v4',
  path: 'comments/settings',
  permission: 'settings.content.read',
  title: 'admin.moduleSettings.comments',
  pathMatch: 'full',
  loadComponent: () =>
    import('./admin/comments-settings-page/comments-settings-page').then(
      m => m.CommentsSettingsPage,
    ),
  confirmLeave: true,
  layout: 'form',
} as const;

const loadList = (): Promise<typeof AdminComments> => import('./admin').then(m => m.AdminComments);

export const commentsModule: AdminModuleDescriptor = {
  handbook: 'comments',
  id: 'comments',
  policy: {
    requiresContentModel: 'v4',
    retained: { read: readComments },
    privacy: 'admin.commentsSettings.privacy',
  },
  dashboardTile: {
    permission: readComments,
    slot: 'messages',
    loadingLabels: ['admin.comments.status.pending', 'admin.comments.status.approved'],
    order: 10,
    supplemental: true,
    loadComponent: () => import('./admin/comments-tile/comments-tile').then(m => m.CommentsTile),
  },
  loadPostSettings: () =>
    import('./admin/post-comment-settings/post-comment-settings').then(m => m.PostCommentSettings),
  operatorField: 'admin.operator.field.moderationRecipients',
  fields: [
    {
      route: '/' + settings.path,
      permission: settings.permission,
      labels: [
        'admin.commentsSettings.defaultOpen',
        'admin.commentsSettings.audience',
        'admin.commentsSettings.notify',
      ],
    },
  ],
  label: 'admin.moduleNames.comments',
  icon: 'chat_bubble',
  slot: 'work',
  order: 50,
  module: 'comments',
  entries: [
    {
      title: 'admin.nav.moderation',
      route: '/comments',
      permission: readComments,
      module: 'comments',
      contentModel: 'v4',
      count: 'commentsPending',
    },
  ],
  settings,
  pages: [
    settings,
    {
      path: 'comments',
      children: [
        {
          path: '',
          loadComponent: loadList,
        },
        {
          path: ':id',
          loadComponent: loadList,
          title: 'admin.comments.detail',
          layout: 'workspace',
          permission: readComments,
        },
      ],
      title: 'admin.nav.moderation',
      list: true,
      layout: 'workspace',
      permission: readComments,
      contentModel: 'v4',
    },
  ],
};

export const registration = { order: 50, module: commentsModule };
