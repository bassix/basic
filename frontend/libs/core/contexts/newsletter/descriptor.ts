import type { AdminModuleDescriptor } from '@basic/features/admin-layout/admin-modules';

import type { AdminNewsletterSubscribers } from './admin';

const readCampaigns = 'newsletter.campaigns.read';
const readSubscribers = 'newsletter.subscribers.read';
const settings = {
  path: 'newsletter/settings',
  permission: 'mail.accounts.read',
  title: 'admin.moduleSettings.newsletter',
  pathMatch: 'full',
  loadComponent: () =>
    import('./admin/newsletter-settings/newsletter-settings').then(m => m.AdminNewsletterSettings),
  layout: 'form',
} as const;

const loadList = (): Promise<typeof AdminNewsletterSubscribers> =>
  import('./admin').then(m => m.AdminNewsletterSubscribers);

export const newsletterModule: AdminModuleDescriptor = {
  handbook: 'newsletter',
  id: 'newsletter',
  policy: { retained: { read: 'newsletter.subscribers.read', grant: 'newsletter.erase' } },
  dashboardTile: {
    permission: 'newsletter.subscribers.read',
    slot: 'mail',
    order: 30,
    supplemental: true,
    loadComponent: () =>
      import('./admin/newsletter-tile/newsletter-tile').then(m => m.NewsletterTile),
  },
  refreshPrefix: 'newsletter',
  label: 'admin.moduleNames.newsletter',
  icon: 'send',
  slot: 'work',
  order: 60,
  module: 'newsletter',
  search: [
    {
      group: 'admin.nav.subscribers',
      provider: 'newsletter',
      list: '/newsletter/subscribers',
      parameter: 'search',
    },
  ],
  entries: [
    {
      title: 'admin.nav.subscribers',
      route: '/newsletter/subscribers',
      permission: readSubscribers,
      module: 'newsletter',
    },
    {
      title: 'admin.nav.newsletterLists',
      route: '/newsletter/lists',
      permission: readSubscribers,
      module: 'newsletter',
    },
    {
      title: 'admin.nav.newsletterSegments',
      route: '/newsletter/subscribers',
      query: { view: 'segments' },
      permission: readSubscribers,
      module: 'newsletter',
    },
    {
      title: 'admin.nav.campaigns',
      route: '/newsletter/campaigns',
      permission: readCampaigns,
      module: 'newsletter',
    },
  ],
  settings,
  pages: [
    settings,
    {
      path: 'newsletter/subscribers',
      title: 'admin.nav.newsletter',
      list: true,
      layout: 'workspace',
      permission: readSubscribers,
      children: [
        {
          path: '',
          loadComponent: loadList,
        },
        {
          path: ':id',
          loadComponent: loadList,
          title: 'admin.newsletter.detail',
          layout: 'workspace',
        },
      ],
    },
    {
      path: 'newsletter/lists',
      loadComponent: loadList,
      lists: true,
      title: 'admin.nav.newsletterLists',
      list: true,
      layout: 'workspace',
      permission: readSubscribers,
    },
    {
      path: 'newsletter/campaigns',
      loadComponent: () => import('./admin').then(m => m.AdminNewsletterCampaigns),
      title: 'admin.nav.campaigns',
      list: true,
      layout: 'workspace',
      permission: readCampaigns,
    },
    {
      path: 'newsletter/campaigns/:id',
      confirmLeave: true,
      loadComponent: () => import('./admin').then(m => m.AdminNewsletterCampaignEditor),
      title: 'admin.nav.campaign',
      layout: 'workspace',
      permission: readCampaigns,
    },
  ],
};

export const registration = { order: 60, module: newsletterModule };
