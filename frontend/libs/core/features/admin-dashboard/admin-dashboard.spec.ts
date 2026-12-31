import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { type AdminMe, ModuleState } from '@basic/api';
import { FAKE_ADMIN, FAKE_EDITORIAL, FAKE_HEALTH, FAKE_SCHEDULE } from '@basic/api/fake';
import type { Locale } from '@basic/i18n';
import { firstValueFrom, Subject } from 'rxjs';

import { find } from '../../testing/dom';
import { STARTER_ADMIN_MODULES } from '../admin-layout/admin-modules';

import {
  answer,
  CONTENT_SUMMARY,
  hrefs,
  http,
  kpiHeadings,
  MEDIA_SUMMARY,
  render as dashboard,
  sent,
  texts,
  update,
} from './dashboard-testing';
import { DASHBOARD_MODULES } from './dashboard-tile';

@Component({ selector: 'bx-test-first', template: 'First' })
class First {}
@Component({ selector: 'bx-test-second', template: 'Second' })
class Second {}

function render(account: AdminMe, locale: Locale = 'en'): Promise<HTMLElement> {
  return dashboard(account, locale, [{ provide: DASHBOARD_MODULES, useValue: [] }]);
}

const HEALTH = '/api/health';
const SCHEDULE = '/api/admin/schedule';
const CONTENT = '/api/admin/content-summary';
const MEDIA = '/api/admin/media-summary';
const OUTBOX = '/api/admin/outbox';
afterEach(() => localStorage.clear());

describe('AdminDashboard', () => {
  it('constrains recent titles and topics inside touch links before truncating them', () => {
    const card = readFileSync(join(__dirname, 'admin-recent-card.scss'), 'utf8');
    // The rules of the link lines are shared with the page of a customer; the card has to include them.
    expect(card).toContain('@include entry-links.entry-links;');
    const styles =
      card + readFileSync(join(__dirname, '../admin-layout/_entry-links.scss'), 'utf8');
    expect(styles).toMatch(/\.entry \{[^}]*@apply [^;]*min-w-0 flex-col items-stretch/);
    expect(styles).toMatch(/\.name \{\s*@apply min-w-0 truncate/);
    expect(styles).toMatch(/\.topic \{\s*@apply min-w-0 truncate/);
  });

  it('fills separate tablet content and media rows and the last communication row', () => {
    // Row sizes and equal heights are measured by layout-admin; JSDOM guards the responsive span contract.
    const scss = readFileSync(join(__dirname, 'admin-kpis.scss'), 'utf8');
    const content = /\.tiles > \.content:last-child \{\s*@apply ([^;]+);/.exec(scss)?.[1] ?? '';
    const last =
      /\.tiles > :last-child:nth-child\(odd\),\s*\.tiles > \.content \+ :last-child \{\s*@apply ([^;]+);/.exec(
        scss,
      )?.[1] ?? '';

    expect(content.split(/\s+/)).toContain('md:col-span-2');
    expect(last.split(/\s+/)).toEqual(['md:col-span-2', 'xl:col-span-1']);
    const section = /\.kpi-section \{\s*@apply ([^;]+);/.exec(scss)?.[1] ?? '';
    const tiles = /\.tiles \{\s*@apply ([^;]+);/.exec(scss)?.[1] ?? '';
    expect(section.split(/\s+/)).toEqual(expect.arrayContaining(['flex', 'flex-col']));
    expect(tiles.split(/\s+/)).toContain('flex-1');
  });

  it('shows one empty state and requests no tile data without dashboard permissions', async () => {
    const root = await render({ ...FAKE_ADMIN, permissions: [] });

    expect(texts(root, 'bx-empty-state .heading')).toEqual(['Dashboard']);
    expect(find(root, 'bx-empty-state .text').textContent?.trim()).toBe(
      'There are no dashboard items available for your account.',
    );
    expect(root.querySelector('bx-admin-kpis')).toBeNull();
    expect(http.match(() => true)).toHaveLength(0);
  });

  it('orders descriptor tiles and removes them when the module switches off', async () => {
    const load = jest.fn(() => Promise.resolve(First));
    const denied = jest.fn(() => Promise.resolve(Second));
    const home = {
      module: 'sample',
      dashboardTile: {
        slot: 'messages',
        permission: 'sample.read',
        order: 10,
        loadComponent: load,
      },
    };
    const root = await dashboard(
      { ...FAKE_ADMIN, modules: ['sample'], permissions: ['sample.read'] },
      'en',
      [
        {
          provide: DASHBOARD_MODULES,
          useValue: [
            {
              ...home,
              dashboardTile: {
                ...home.dashboardTile,
                order: 20,
                loadComponent: () => Promise.resolve(Second),
              },
            },
            home,
            {
              ...home,
              dashboardTile: {
                ...home.dashboardTile,
                permission: 'secret.read',
                loadComponent: denied,
              },
            },
          ],
        },
      ],
    );
    expect(texts(root, '.tiles')).toEqual(['FirstSecond']);
    expect(load).toHaveBeenCalledTimes(1);
    expect(denied).not.toHaveBeenCalled();
    TestBed.inject(ModuleState).adopt([]);
    await update();
    expect(root.querySelector('bx-admin-kpis')).toBeNull();
    expect(texts(root, 'bx-empty-state .heading')).toEqual(['Dashboard']);
  });

  it('shows the KPI skeleton until the tile loads and isolates a rejected chunk', async () => {
    const chunk = new Subject<typeof First>();
    const home = {
      module: 'sample',
      label: 'admin.moduleNames.generic',
      icon: 'inbox',
      dashboardTile: {
        slot: 'messages',
        permission: 'blog.read',
        order: 10,
        loadComponent: () => firstValueFrom(chunk),
      },
    };
    const root = await dashboard({ ...FAKE_ADMIN, modules: ['sample'] }, 'en', [
      { provide: DASHBOARD_MODULES, useValue: [...STARTER_ADMIN_MODULES, home] },
    ]);
    const cell = find(root, '.module-tile');
    expect(cell.querySelectorAll('bx-skeleton .shape')).toHaveLength(3);
    expect(cell.querySelector('bx-card bx-skeleton')).not.toBeNull();
    expect(find(cell, 'bx-card .heading').textContent).toContain('Module');

    chunk.error(new Error('Chunk unavailable'));
    await update();
    expect(cell.childElementCount).toBe(0);

    await answer(sent(OUTBOX)[0], { items: [], total: 2, page: 1, pages: 1 });
    await answer(sent('/api/admin/mail-account')[0], null, 500);
    await answer(sent(HEALTH)[0], FAKE_HEALTH);
    await answer(sent(SCHEDULE)[0], FAKE_SCHEDULE);
    await answer(sent(CONTENT)[0], CONTENT_SUMMARY);
    await answer(sent(MEDIA)[0], MEDIA_SUMMARY);
    TestBed.inject(ModuleState).adopt(['sample', 'statistics']);
    await update();

    expect(texts(root, 'a[href="/email/outbox?sending=failed"]')).toEqual(['2']);
    expect(root.querySelector('bx-admin-mail-tile bx-error-state')).not.toBeNull();
    expect(texts(root, 'bx-admin-health-card .status > bx-badge')).toEqual(['Operational']);
    expect(texts(root, 'bx-admin-recent-card .name')).toContain('About us');
    expect(kpiHeadings(root)).toContain('Website usage');
  });

  it('reserves the overview card span while its chunk loads', async () => {
    const chunk = new Subject<typeof First>();
    const home = {
      module: 'sample',
      dashboardTile: {
        slot: 'overview',
        permission: 'sample.read',
        order: 10,
        loadComponent: () => firstValueFrom(chunk),
      },
    };
    const root = await dashboard(
      { ...FAKE_ADMIN, modules: ['sample'], permissions: ['sample.read'] },
      'en',
      [{ provide: DASHBOARD_MODULES, useValue: [home] }],
    );
    expect(root.querySelector('bx-admin-kpis > bx-skeleton.overview-loading')).not.toBeNull();
    const scss = readFileSync(join(__dirname, 'admin-kpis.scss'), 'utf8');
    expect(scss).toMatch(/\.overview-loading \{\s*@apply col-span-full 3xl:col-span-4;/);
    chunk.next(First);
    await update();
    expect(root.querySelector('.overview-loading')).toBeNull();
    expect(texts(root, 'bx-test-first')).toEqual(['First']);
  });

  it.each(['v3', 'v4'] as const)(
    'links content counts and recent entries for %s',
    async contentModel => {
      const root = await render(
        {
          ...FAKE_EDITORIAL,
          ...(contentModel === 'v4' ? { contentModel } : {}),
          permissions: ['blog.read'],
        },
        'de',
      );
      const request = sent(CONTENT)[0];

      expect(request?.request.params.get('locale')).toBe(contentModel === 'v4' ? 'de' : null);
      await answer(request, CONTENT_SUMMARY);
      expect(hrefs(root, 0)).toEqual(
        contentModel === 'v4'
          ? [
              '/content/pages?state=published',
              '/content/pages?state=draft',
              '/content/pages?state=scheduled',
              '/content/pages?state=expired',
              '/content/blocks?usage=unused',
              '/content/posts?state=published',
              '/content/posts?state=draft',
              '/content/posts?state=scheduled',
              '/content/posts?state=expired',
            ]
          : [
              '/content/pages?status=published',
              '/content/pages?status=draft',
              '/content/pages?status=scheduled',
              '/content/pages?status=expired',
              '/content/pages?notPlaced=1',
              '/content/posts?status=published',
              '/content/posts?status=draft',
              '/content/posts?status=scheduled',
              '/content/posts?status=expired',
            ],
      );
      expect(find(root, 'bx-admin-recent-card .entry').getAttribute('href')).toBe(
        contentModel === 'v4' ? '/content/pages/c1' : '/content/c1',
      );
      if (contentModel === 'v4') {
        TestBed.inject(ModuleState).adopt([]);
        await update();
        expect(hrefs(root, 0).some(href => href?.startsWith('/content/posts'))).toBe(false);
      }
      http.verify();
    },
  );

  it.each([
    [FAKE_HEALTH, 'Operational', 'success'],
    [{ ...FAKE_HEALTH, queue: 'degraded' }, 'Degraded', 'warning'],
  ])(
    'shows the system status as text and icon, not by colour alone',
    async (health, text, tone) => {
      const root = await render(FAKE_ADMIN);

      await answer(sent(HEALTH)[0], health);
      await answer(sent(SCHEDULE)[0], FAKE_SCHEDULE);
      const badge = find(root, 'bx-admin-health-card bx-badge');

      expect(badge.textContent?.trim()).toBe(text);
      expect(badge.getAttribute('data-tone')).toBe(tone);
      expect(badge.querySelector('bx-icon')).not.toBeNull();
      expect(texts(root, 'bx-admin-health-card dt')).toEqual([
        'Database',
        'Mail queue',
        'Scheduled jobs',
        'Version',
      ]);
      expect(find(root, 'bx-admin-health-card .header .meta').textContent).toMatch(
        /^\s*As of \d{2}:\d{2}\s*$/,
      );
    },
  );

  it('retries a failed system status read from its own error state', async () => {
    const root = await render(FAKE_ADMIN);

    await answer(sent(HEALTH)[0], null, 500);
    const error = find(root, 'bx-admin-health-card bx-error-state');
    expect(error.querySelector('[role="alert"]')).not.toBeNull();
    find<HTMLButtonElement>(error, 'button').click();
    await update();
    expect(sent(HEALTH)).toHaveLength(1);
    expect(sent(CONTENT)).toHaveLength(1);
  });

  it('reads the 503 of an unready backend as a failed system', async () => {
    const root = await render(FAKE_ADMIN);

    await answer(sent(HEALTH)[0], { status: 'failed' }, 503);
    await answer(sent(SCHEDULE)[0], null, 500);

    expect(find(root, 'bx-admin-health-card bx-badge').textContent?.trim()).toBe('Failed');
    expect(root.querySelector('bx-admin-health-card bx-error-state')).toBeNull();
  });

  it('marks a failing outbox as a warning badge with a number, not by colour alone', async () => {
    const root = await render(FAKE_ADMIN);

    await answer(sent(OUTBOX)[0], { items: [], total: 2, page: 1, pages: 1 });
    const badge = find(root, '.kpi-section:last-of-type bx-admin-kpi-tile bx-badge');

    expect(badge.getAttribute('data-tone')).toBe('warning');
    expect(badge.textContent?.trim()).toBe('2');
    expect(badge.querySelector('bx-icon')).not.toBeNull();
  });

  it('shows an error state in its own tile and loads that tile again on retry', async () => {
    const root = await render(FAKE_EDITORIAL);

    await answer(sent(MEDIA)[0], null, 500);
    const tile = find(root, '.kpi-section:first-of-type bx-admin-kpi-tile:last-child');

    expect(tile.querySelector('bx-error-state [role="alert"]')).not.toBeNull();
    find<HTMLButtonElement>(tile, 'bx-button button').click();
    await update();
    expect(sent(MEDIA)).toHaveLength(1);
  });

  it('notes that the content counts are capped', async () => {
    const root = await render(FAKE_EDITORIAL);

    await answer(sent(CONTENT)[0], { ...CONTENT_SUMMARY, truncated: true });

    expect(find(root, 'bx-admin-kpi-tile .note').textContent).toContain('newest');
  });
});

it('opens the v4 Posts dialog from the dashboard only while Blog is active', async () => {
  const root = await render({
    ...FAKE_ADMIN,
    contentModel: 'v4',
    permissions: ['page.read', 'page.write'],
  });
  const navigate = jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const modules = TestBed.inject(ModuleState);
  modules.adopt(['blog']);
  await update();
  const action = () =>
    [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === 'New post');
  action()?.click();
  expect(navigate).toHaveBeenCalledWith('/content/posts?create=post');
  modules.adopt([]);
  await update();
  expect(action()).toBeUndefined();
});
