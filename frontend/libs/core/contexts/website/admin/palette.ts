import type { AdminModuleDescriptor } from '@basic/features/admin-layout/admin-modules';

import { OPERATOR_SECTIONS, TEXT_FIELDS } from './operator/operator-fields.ts';
export const websiteFields = (
  modules: readonly AdminModuleDescriptor[],
): AdminModuleDescriptor['fields'] => [
  {
    route: '/settings/website',
    permission: 'settings.identity.read',
    labels: ['site', 'siteName', 'defaultLocale', 'locales', 'shareImage.label'].map(
      key => 'admin.settings.identity.' + key,
    ),
  },
  {
    route: '/settings/website',
    permission: 'operator.read',
    labels: [
      'palette.publicContact',
      'admin.nav.operator',
      ...OPERATOR_SECTIONS.map(section => 'admin.operator.section.' + section),
      ...TEXT_FIELDS.map(field => 'admin.operator.field.' + field.key),
      ...['name', 'address', 'email', 'phone'].map(key => 'admin.operator.person.' + key),
      'admin.operator.field.systemRecipients',
    ],
  },
  ...modules.flatMap(({ module, operatorField }) =>
    operatorField
      ? [
          {
            route: '/settings/website',
            permission: 'operator.read',
            module,
            labels: [operatorField],
          },
        ]
      : [],
  ),
  {
    route: '/settings/design',
    permission: 'settings.identity.read',
    labels: ['font', 'seed.primary', 'seed.secondary', 'seed.tertiary'].map(
      key => 'admin.settings.identity.' + key,
    ),
  },
  { route: '/settings/legal', permission: 'legal.read', labels: ['admin.nav.legal'] },
  {
    route: '/settings/legal',
    permission: 'settings.content.read',
    labels: [
      'consent.title',
      'admin.settings.content.legal',
      'admin.settings.content.terms',
      'admin.settings.content.showTemplateNotice',
      'admin.settings.content.cookieNotice.enabled',
      'admin.settings.content.cookieNotice.text',
      'admin.settings.content.cookieNotice.link',
    ],
  },
  {
    route: '/settings/form-protection',
    permission: 'settings.security.read',
    labels: [
      'antispam',
      'challengeLabel',
      'spamWords',
      'budgets',
      'budget.intakePerHour',
      'budget.queueMax',
    ].map(key => 'admin.settings.security.' + key),
  },
  {
    route: '/settings/security',
    permission: 'settings.security.read',
    labels: ['auth.devices.remember', 'auth.devices.title', 'admin.devices.days'],
  },
];
