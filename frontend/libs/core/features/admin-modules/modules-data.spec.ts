import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type Routes } from '@angular/router';
import { type AdminModule } from '@basic/api';
import {
  type AdminModuleDescriptor,
  STARTER_ADMIN_MODULES,
} from '@basic/features/admin-layout/admin-modules';
import { adminPage } from '@basic/features/admin-layout/admin-page';

import { moduleCards, moduleHome, moduleSettings, switchFacts } from './modules-data';

function module(id: string, state: Partial<AdminModule> = {}): AdminModule {
  return {
    id,
    core: false,
    available: true,
    active: true,
    default: true,
    origin: 'starter',
    ...state,
  };
}

const WRITTEN = new Set([
  'admin.moduleNames.newsletter',
  'project.services.name',
  'project.services.purpose',
]);
const written = (key: string): boolean => WRITTEN.has(key);

describe('moduleCards', () => {
  it('honours manifest confirmation requirements and falls back for older installations', () => {
    const cards = moduleCards(
      [
        module('statistics', { deletionRequiresPassword: true }),
        module('contact'),
        module('statistics'),
      ],
      written,
    );
    expect(cards.map(card => card.deletionRequiresPassword)).toEqual([true, true, false]);
  });
  it('lists the available optional modules in the order of the manifest', () => {
    const cards = moduleCards(
      [
        module('website', { core: true }),
        module('customers', { available: false, active: false }),
        module('newsletter'),
        module('project_services', { active: false, origin: 'project' }),
      ],
      written,
    );

    expect(cards.map(card => [card.id, card.state])).toEqual([
      ['newsletter', 'on'],
      ['project_services', 'off'],
      ['website', 'on'],
    ]);
  });

  it('resolves both dependency directions and follows the build-out descriptor order', () => {
    const rows = moduleCards(
      [
        module('blog'),
        module('comments', { requires: ['blog'] }),
        module('project_b', { origin: 'project' }),
        module('project_a', { origin: 'project' }),
      ],
      written,
      ['a', 'b'].map(id => ({
        id,
        icon: 'inbox',
        label: id,
        order: 1,
        slot: 'work',
        module: 'project_' + id,
        opens: { title: id, route: '/' + id },
      })),
    );
    expect(rows.map(row => [row.section, row.id])).toEqual([
      ['optional', 'blog'],
      ['optional', 'comments'],
      ['project', 'project_a'],
      ['project', 'project_b'],
    ]);
    expect(rows[0]?.usedBy.map(item => item.id)).toEqual(['comments']);
    expect(rows[1]?.requires.map(item => item.id)).toEqual(['blog']);
  });

  it.each([
    'customers',
    'customer_account',
    'contact',
    'blog',
    'newsletter',
    'statistics',
    'comments',
  ])('gives available optional %s its facts and confirmed switch', id => {
    const [card] = moduleCards([module(id)], written);
    expect(card).toEqual(
      expect.objectContaining({
        id,
        state: 'on',
        switchable: true,
        purpose: 'admin.modules.starter.' + id,
      }),
    );
    expect(card?.facts).toHaveLength(id === 'customers' ? 5 : 6);
    expect(card?.facts.map(fact => fact.label)).toContain('admin.modules.fact.privacy');
  });

  it('describes Customers in administration without claiming a website change', () => {
    const [card] = moduleCards([module('customers', { active: false })], written);
    expect(card).toMatchObject({
      id: 'customers',
      state: 'off',
      switchable: true,
      purpose: 'admin.modules.starter.customers',
    });
    if (!card) throw new Error('Missing Customers');
    expect(switchFacts(card).map(fact => fact.label)).toEqual(
      ['admin', 'mail', 'thirdParties', 'privacy', 'data'].map(key => 'admin.modules.fact.' + key),
    );
    expect(card.facts[0]?.text).toBe('admin.modules.starter.customers');
  });

  it('names the mail of the customer area, which has no home of its own, and offers the deletion of its data', () => {
    const [card] = moduleCards([module('customer_account')], written);

    expect(card?.facts.map(fact => fact.text)).toContain(
      'admin.modules.starter.customer_accountMail',
    );
    expect(card?.noErase).toBeUndefined();
  });

  it('gives a module of the build-out its own texts, the six facts and the switch', () => {
    const [card] = moduleCards([module('project_services', { active: false })], written);

    expect(card).toEqual(
      expect.objectContaining({
        name: 'project.services.name',
        purpose: 'project.services.purpose',
        switchable: true,
      }),
    );
    expect(card?.facts.map(fact => fact.text)).toEqual([
      'project.services.facts.website',
      'project.services.facts.admin',
      'project.services.facts.mail',
      'admin.modules.noThirdParties',
      'admin.modules.noPrivacy',
      'project.services.facts.data',
    ]);
  });

  it('names the customer area by its own text where an installation has it', () => {
    // The six other languages hold the same keys as English (admin-texts.spec.ts).
    const { moduleNames } = JSON.parse(
      readFileSync(join(__dirname, '..', '..', 'i18n', 'en', 'admin.json'), 'utf8'),
    ) as { moduleNames: Record<string, string> };
    const key = 'admin.moduleNames.customer_account';
    const [card] = moduleCards(
      [module('customer_account')],
      asked => asked === key && 'customer_account' in moduleNames,
    );

    expect([card?.name, moduleNames['customer_account']]).toEqual([key, 'Customer area']);
  });

  it('never shows an id and offers no switch for a module that does not say what it adds', () => {
    const cards = moduleCards([module('project_fleet'), module('statistics')], written);

    expect(cards.map(card => [card.name, card.switchable, card.facts.length])).toEqual([
      ['admin.moduleNames.generic', false, 0],
      ['admin.moduleNames.generic', true, 6],
    ]);
  });
});

describe('switchFacts', () => {
  const [off] = moduleCards([module('project_services', { active: false })], written);
  const [on] = moduleCards([module('project_services')], written);
  const labels = (card: typeof off): string[] =>
    card === undefined ? [] : switchFacts(card).map(fact => fact.label.replace(/^.*\./, ''));

  it('names what switching on adds', () => {
    expect(labels(off)).toEqual(['website', 'admin', 'mail', 'thirdParties', 'privacy']);
  });

  it('names what switching off removes, what keeps running and that the data stays', () => {
    expect(labels(on)).toEqual([
      'website',
      'admin',
      'mail',
      'thirdParties',
      'privacy',
      'keepsRunning',
      'data',
    ]);
  });
});

describe('moduleHome', () => {
  const homes: AdminModuleDescriptor[] = [
    {
      id: 'project_services',
      label: 't',
      icon: 'inbox',
      slot: 'work',
      order: 100,
      module: 'project_services',
      opens: { title: 't', route: '/project/services', permission: 'project.services.read' },
    },
    ...STARTER_ADMIN_MODULES,
  ];

  it('has no blog link when Content opens a page directly', () => {
    const content: AdminModuleDescriptor = {
      id: 'content',
      label: 'Content',
      icon: 'inbox',
      slot: 'work',
      order: 100,
      opens: { title: 'Pages', route: '/content/pages' },
    };

    expect(moduleHome([content], 'blog')).toBeUndefined();
  });

  it('is the first page of the module that has a home, with the action it needs', () => {
    expect(moduleHome(homes, 'blog')).toEqual({ href: '/content/posts', permission: 'blog.read' });
    expect(moduleHome(homes, 'newsletter')).toEqual({
      href: '/newsletter/subscribers',
      permission: 'newsletter.subscribers.read',
    });
    expect(moduleHome(homes, 'project_services')).toEqual({
      href: '/project/services',
      permission: 'project.services.read',
    });
    expect(moduleHome(homes, 'x')).toBeUndefined();
    expect(moduleHome(homes, 'statistics')).toEqual({
      href: '/statistics',
      permission: 'insights.visitors',
    });
  });
});

describe('moduleSettings', () => {
  const routes: Routes = [
    {
      path: 'statistics/settings',
      data: adminPage({
        title: 'admin.moduleSettings.statistics',
        layout: 'form',
        permission: 'settings.security.read',
      }),
    },
  ];

  it('resolves preferences for Statistics and skips modules without settings', () => {
    expect(moduleSettings(routes, 'statistics')).toEqual({
      href: '/statistics/settings',
      area: 'admin.moduleSettings.statistics',
      permission: 'settings.security.read',
    });
    expect(moduleSettings(routes, 'newsletter')).toBeUndefined();
    expect(moduleSettings([], 'statistics')).toBeUndefined();
  });
});
