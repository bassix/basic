import type { AdminModuleDescriptor } from '@basic/features/admin-layout/admin-modules';

const readOutbox = 'mail.outbox.read';
const readAccount = 'mail.accounts.read';
const readLimit = 'settings.security.read';

const settings = {
  path: 'email/settings',
  permission: readAccount,
  // The sending limit belongs to the security settings and keeps their right.
  alternativePermissions: [readLimit],
  title: 'admin.moduleSettings.email',
  pathMatch: 'full',
  movedSettings: true,
  loadComponent: () =>
    import('./admin/email-settings/email-settings').then(m => m.EmailSettingsPage),
  confirmLeave: true,
  layout: 'form',
} as const;

const section = (
  fragment: string,
  labels: readonly string[],
  permission = readAccount,
): NonNullable<AdminModuleDescriptor['fields']>[number] => ({
  route: '/' + settings.path,
  fragment,
  permission,
  labels,
});

export const emailModule: AdminModuleDescriptor = {
  handbook: 'email',
  id: 'mail',
  manifestId: 'email',
  fixedSettings: {
    path: '/' + settings.path,
    permission: readAccount,
    title: 'admin.nav.settings',
    delivery: true,
  },
  kpi: { outbox: readOutbox, mail: readAccount },
  refreshPrefix: 'email',
  fields: [
    section('mail-account', [
      'admin.communication.sender',
      'admin.communication.label',
      'admin.communication.fromName',
    ]),
    section(
      'mail-smtp',
      ['smtp', 'host', 'port', 'encryption', 'username', 'password'].map(
        key => 'admin.communication.' + key,
      ),
    ),
    section('mail-policy', ['mail.replyMode', 'mail.pauseSending']),
    section('mail-signature', ['mail.signature']),
    section('mail-imap', ['admin.communication.imap']),
    section('mail-copy', ['mail.copyMode']),
    section(
      'mail-limit',
      ['admin.communication.limit', 'admin.settings.security.budget.mailsPerHour'],
      readLimit,
    ),
  ],
  label: 'admin.moduleNames.email',
  icon: 'mail',
  slot: 'foot',
  order: 10,
  entries: [
    {
      title: 'mail.title',
      route: '/email/outbox',
      permission: readOutbox,
      count: 'outboxFailed',
    },
    {
      title: 'admin.nav.mailDeliverability',
      route: '/email/delivery',
      permission: readAccount,
    },
  ],
  settings,
  pages: [
    settings,
    {
      path: 'email/delivery',
      loadComponent: () => import('./admin').then(m => m.AdminMailDeliverability),
      title: 'admin.nav.mailDeliverability',
      layout: 'form',
      permission: readAccount,
    },
    {
      path: 'email/outbox',
      title: 'mail.title',
      list: true,
      layout: 'workspace',
      permission: readOutbox,
      children: [
        {
          path: '',
          loadComponent: () => import('./admin').then(m => m.AdminOutbox),
        },
        {
          path: ':id',
          loadComponent: () => import('./admin').then(m => m.AdminOutboxDetail),
          title: 'mail.outboxCaption',
          layout: 'workspace',
        },
      ],
    },
  ],
};

export const registration = { order: 90, module: emailModule };
