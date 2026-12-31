import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { MODULE_HOMES } from '../../module-homes';

import { STARTER_ADMIN_MODULES } from './admin-modules';

it('keeps the original registry order for consumers outside the sidebar', () => {
  expect(MODULE_HOMES.map(home => home.id)).toEqual([
    'content',
    'media',
    'users',
    'contact',
    'comments',
    'newsletter',
    'customers',
    'statistics',
    'mail',
    'settings',
  ]);
});

it('ends every module that has settings with one entry called Settings, in seven languages', () => {
  const owners = MODULE_HOMES.flatMap(home => {
    const settings = (home.nested ?? home).settings;
    return settings ? [{ id: home.id, route: '/' + settings.path }] : [];
  });
  // Media and Users have no settings of their own; Website is the home "Settings".
  expect(owners.map(({ id }) => id)).toEqual([
    'content',
    'contact',
    'comments',
    'newsletter',
    'customers',
    'statistics',
    'mail',
  ]);
  for (const home of STARTER_ADMIN_MODULES.filter(({ id }) => id !== 'settings')) {
    const route = owners.find(({ id }) => id === home.id)?.route;
    const entries = home.entries ?? [];
    const settings = entries.filter(
      entry => entry.settings === true || entry.route.includes('settings'),
    );
    expect(settings.map(entry => [entry.route, entry.title])).toEqual(
      route ? [[route, 'admin.nav.settings']] : [],
    );
    if (route) expect(entries.at(-1)?.route).toBe(route);
  }
  const names = ['en', 'de', 'fr', 'es', 'it', 'nl', 'pl'].map(language => {
    const file = join(__dirname, '../../i18n', language, 'admin.json');
    return (JSON.parse(readFileSync(file, 'utf8')) as { nav: { settings: string } }).nav.settings;
  });
  expect(names).toEqual([
    'Settings',
    'Einstellungen',
    'Paramètres',
    'Ajustes',
    'Impostazioni',
    'Instellingen',
    'Ustawienia',
  ]);
});

it('keeps the sidebar slots, home order, nesting and ordered entries including settings', () => {
  const sidebar = STARTER_ADMIN_MODULES.map(({ id, slot, order, nested, entries, opens }) => [
    id,
    slot,
    order,
    nested?.id ?? null,
    (entries ?? (opens ? [opens] : [])).map(({ route, title, permission, contentModel }) =>
      [route, title, permission, contentModel].filter(Boolean).join(' '),
    ),
  ]);
  expect(sidebar).toEqual([
    ['dashboard', 'work', 10, null, ['/ admin.nav.dashboard']],
    [
      'content',
      'work',
      20,
      'blog',
      [
        '/content/pages admin.nav.pages blog.read v3',
        '/content/pages admin.nav.pages page.read v4',
        '/content/posts admin.nav.posts blog.read',
        '/content/blocks admin.nav.contents content.read v4',
        '/content/structure admin.pages.structureTitle navigation.write',
        '/content/blog-settings admin.nav.settings settings.content.read',
      ],
    ],
    ['media', 'work', 30, null, ['/media admin.moduleNames.media media.read']],
    [
      'contact',
      'work',
      40,
      null,
      [
        '/contact/requests admin.nav.contact contact.read',
        '/contact/settings admin.nav.settings settings.content.read',
      ],
    ],
    [
      'comments',
      'work',
      50,
      null,
      [
        '/comments admin.nav.moderation comments.read v4',
        '/comments/settings admin.nav.settings settings.content.read v4',
      ],
    ],
    [
      'newsletter',
      'work',
      60,
      null,
      [
        '/newsletter/subscribers admin.nav.subscribers newsletter.subscribers.read',
        '/newsletter/lists admin.nav.newsletterLists newsletter.subscribers.read',
        '/newsletter/subscribers admin.nav.newsletterSegments newsletter.subscribers.read',
        '/newsletter/campaigns admin.nav.campaigns newsletter.campaigns.read',
        '/newsletter/settings admin.nav.settings mail.accounts.read',
      ],
    ],
    [
      'customers',
      'work',
      70,
      null,
      [
        '/customers admin.customers.title customers.read',
        '/customers/settings admin.nav.settings settings.identity.read',
      ],
    ],
    [
      'statistics',
      'work',
      80,
      null,
      [
        '/statistics admin.moduleSettings.overview insights.visitors',
        '/statistics/settings admin.nav.settings settings.security.read',
      ],
    ],
    [
      'mail',
      'foot',
      10,
      null,
      [
        '/email/outbox mail.title mail.outbox.read',
        '/email/delivery admin.nav.mailDeliverability mail.accounts.read',
        '/email/settings admin.nav.settings mail.accounts.read',
      ],
    ],
    ['users', 'foot', 20, null, ['/users admin.nav.users users.read']],
    [
      'settings',
      'foot',
      30,
      null,
      [
        '/settings admin.settings.area.all settings.identity.read',
        '/settings/website admin.settings.area.website settings.identity.read',
        '/settings/design admin.settings.area.design settings.identity.read',
        '/settings/legal admin.settings.area.legal settings.content.read',
        '/settings/form-protection admin.settings.area.protection settings.security.read',
        '/settings/security admin.settings.area.security settings.security.read',
      ],
    ],
    ['modules', 'foot', 40, null, ['/modules admin.nav.modules modules.read']],
  ]);
});

it('gives Contact a distinct home icon and reserves inbox for mail', () => {
  const contact = STARTER_ADMIN_MODULES.find(home => home.id === 'contact');
  expect(contact?.icon).toBe('badge');
  expect(STARTER_ADMIN_MODULES.filter(home => home.icon === contact?.icon)).toEqual([contact]);
});
