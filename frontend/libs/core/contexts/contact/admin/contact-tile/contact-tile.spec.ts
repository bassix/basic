import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { AdminMe } from '@basic/api';
import { FAKE_ADMIN, FAKE_CONTACT, FAKE_EDITORIAL } from '@basic/api/fake';
import { AdminLanguage } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';

import {
  answer,
  CONTENT_SUMMARY,
  hrefs,
  http,
  kpiHeadings,
  MEDIA_SUMMARY,
  render as dashboard,
  sent,
  stats,
  texts,
  update,
} from '../../../../features/admin-dashboard/dashboard-testing';
import { find } from '../../../../testing/dom';
import { type ContactRequestPage, ContactRequestsApi, HttpContactRequestsApi } from '../../api';

afterEach(() => localStorage.clear());

const CONTACT_LIST = '/api/admin/contact-requests';
const HEALTH = '/api/health';

const PAGE: ContactRequestPage = {
  items: [
    {
      id: 'a1',
      name: 'Mila Novak',
      email: 'mila@example.com',
      subject: 'Quote for a new roof',
      message: 'Could you send us a quote?',
      status: 'new',
      createdAt: '2026-10-29T08:30:00Z',
    },
    {
      id: 'b2',
      name: 'Jonas Weber',
      email: 'jonas@example.com',
      subject: null,
      message: 'Hello, we would like to book a consultation next week if that is possible.',
      status: 'new',
      createdAt: '2026-10-28T16:05:00Z',
    },
  ],
  total: 7,
  page: 1,
  pages: 2,
  counts: { new: 7, read: 1, done: 1, spam: 1, trash: 0 },
};

/** The newest requests for Recent activity; its seven-day number reads the same list with `limit=1`. */
const newest = (): TestRequest[] =>
  http.match(request => request.url === CONTACT_LIST && request.params.get('limit') === '5');
/** The seven-day number of the contact tile: the list read with `limit=1`. */
const week = (): TestRequest[] =>
  http.match(request => request.url === CONTACT_LIST && request.params.get('limit') === '1');
const USAGE = '/api/admin/insights/summary';
const CONTENT = '/api/admin/content-summary';
const MEDIA = '/api/admin/media-summary';
const OUTBOX = '/api/admin/outbox';
const MAIL = '/api/admin/mail-account';
const NEWSLETTER_LISTS = '/api/admin/newsletter/lists';

function render(account: AdminMe): Promise<HTMLElement> {
  return dashboard(
    { ...account, modules: account.modules?.filter(id => id !== 'newsletter') },
    'en',
    [{ provide: ContactRequestsApi, useClass: HttpContactRequestsApi }],
  );
}

describe('Contact on the dashboard', () => {
  it('shows an administrator the tiles in order, the system status in its place and leaves the website link to the app bar', async () => {
    const root = await render(FAKE_ADMIN);

    expect(kpiHeadings(root)).toEqual([
      'Content',
      'Media',
      'Contact requests',
      'Outbox',
      'E-mail',
      'System status',
      'Recent activity',
      'Website usage',
    ]);
    expect(texts(root, '.section-heading')).toEqual(['Content and media', 'Messages']);
    expect(
      root.querySelector('bx-admin-kpi-tile [role="heading"]')?.getAttribute('aria-level'),
    ).toBe('3');
    expect(newest()).toHaveLength(1);
    expect(sent(HEALTH)).toHaveLength(1);
    expect(root.querySelector('.website')).toBeNull();
    expect(root.querySelector('bx-admin-dashboard > .header')).toBeNull();
    expect(root.querySelector('bx-admin-shortcuts-card')).toBeNull();
    expect(root.querySelector('bx-admin-contact-card')).toBeNull();
  });

  it('shows the contact service its tiles and never asks for the system status', async () => {
    const root = await render(FAKE_CONTACT);

    expect(kpiHeadings(root)).toEqual(['Contact requests', 'Outbox', 'Recent activity']);
    expect(sent(HEALTH)).toHaveLength(0);
    expect(texts(root, '.section-heading')).toEqual(['Messages']);
    expect(root.querySelector('.kpi-section')?.getAttribute('aria-labelledby')).toBe(
      'dashboard-communication',
    );
  });

  it('shows editorial staff no contact tile and sends no request for contact requests or health', async () => {
    const root = await render(FAKE_EDITORIAL);

    expect(kpiHeadings(root)).not.toContain('Contact requests');
    expect(kpiHeadings(root)).not.toContain('System status');
    expect(http.match(() => true).map(request => request.request.url)).not.toContain(CONTACT_LIST);
    expect(root.querySelector('.website')).toBeNull();
  });

  it('marks a completed request with an unread reply in recent activity', async () => {
    const root = await render(FAKE_CONTACT);
    await answer(week()[0], PAGE);
    await answer(newest()[0], {
      ...PAGE,
      items: [{ ...PAGE.items[0], status: 'done', unreadReply: true }],
    });
    expect(texts(root, '.entry .topic')).toContain('New customer answer · Quote for a new roof');
  });

  it('lists the newest five new requests in Recent activity with name, subject or first words and time', async () => {
    const root = await render(FAKE_CONTACT);
    const [request] = newest();

    expect(request?.request.params.toString()).toBe('status=activity&limit=5');
    await answer(week()[0], PAGE);
    await answer(request, PAGE);
    const tile = find(root, 'bx-admin-recent-card');

    expect(texts(tile, '.entry .name')).toEqual(['Mila Novak', 'Jonas Weber']);
    expect(texts(tile, '.entry .topic')).toEqual([
      'Quote for a new roof',
      'Hello, we would like to book a consultation …',
    ]);
    expect(texts(tile, '.entry time')).toEqual(['29/10/2026, 09:30', '28/10/2026, 17:05']);
    expect(root.querySelector('bx-admin-kpi-tile .entry')).toBeNull();
    expect(
      Array.from(tile.querySelectorAll('.entry')).map(link => link.getAttribute('href')),
    ).toEqual(['/contact/requests/a1', '/contact/requests/b2']);
    expect(find(tile, '.foot').textContent?.trim()).toBe('Open contact requests');
    expect(find(tile, '.foot').getAttribute('href')).toBe('/contact/requests');
  });

  it('limits every permitted activity list to five rows', async () => {
    const root = await render(FAKE_ADMIN);
    const contacts = Array.from({ length: 6 }, (_, index) => ({
      ...PAGE.items[0],
      id: `request-${index}`,
    }));
    const content = Array.from({ length: 6 }, (_, index) => ({
      ...CONTENT_SUMMARY.recent[0],
      id: `content-${index}`,
    }));
    const media = Array.from({ length: 6 }, (_, index) => ({
      ...MEDIA_SUMMARY.recent[0],
      id: `media-${index}`,
    }));

    await answer(newest()[0], { ...PAGE, items: contacts });
    await answer(sent(CONTENT)[0], { ...CONTENT_SUMMARY, recent: content });
    await answer(sent(MEDIA)[0], { ...MEDIA_SUMMARY, recent: media });

    expect(texts(root, 'bx-admin-recent-card .list-label')).toEqual([
      'Content',
      'Media uploads',
      'Contact requests',
    ]);
    expect(
      Array.from(root.querySelectorAll('bx-admin-recent-card .entries')).map(
        list => list.children.length,
      ),
    ).toEqual([5, 5, 5]);
  });

  it('says so when there is no new request', async () => {
    const root = await render(FAKE_CONTACT);

    await answer(week()[0], PAGE);
    await answer(newest()[0], { ...PAGE, items: [], total: 0, pages: 1 });

    expect(find(root, 'bx-admin-recent-card .empty').textContent?.trim()).toBe('No new requests');
  });

  it('shows an error state with the status and loads again on retry', async () => {
    const root = await render(FAKE_CONTACT);

    await answer(week()[0], PAGE);
    await answer(newest()[0], null, 500);
    const error = find(root, 'bx-admin-kpi-tile bx-error-state');

    expect(error.querySelector('[role="alert"]')).not.toBeNull();
    expect(error.textContent).toContain('Not loaded');
    expect(error.querySelector('dd')?.textContent?.trim()).toBe('500');

    find<HTMLButtonElement>(error, 'bx-button button').click();
    await update();
    expect(newest()).toHaveLength(1);
  });

  it('keeps the error state in the language the person switches to', async () => {
    const root = await render(FAKE_CONTACT);

    await answer(week()[0], PAGE);
    await answer(newest()[0], null, 500);
    await TestBed.inject(AdminLanguage).choose('de');
    await update();

    expect(find(root, 'bx-admin-kpi-tile bx-error-state').textContent).toContain('Nicht geladen');
  });
  it('speaks every supported language without rebuilding the dashboard', async () => {
    const root = await render(FAKE_ADMIN);
    for (const locale of SUPPORTED_LOCALES) {
      await TestBed.inject(AdminLanguage).choose(locale);
      await update();
      const { dashboard, statistics } = JSON.parse(
        readFileSync(join(__dirname, '..', '..', '..', '..', 'i18n', locale, 'admin.json'), 'utf8'),
      ) as {
        dashboard: { kpi: Record<string, { title: string }>; health: { title: string } };
        statistics: { tile: { title: string } };
      };

      expect(kpiHeadings(root)).toEqual([
        dashboard.kpi['content']?.title,
        dashboard.kpi['media']?.title,
        dashboard.kpi['contact']?.title,
        dashboard.kpi['outbox']?.title,
        dashboard.kpi['mail']?.title,
        dashboard.health.title,
        dashboard.kpi['recent']?.title,
        statistics.tile.title,
      ]);
    }
  });
});

it('hides off-module tiles and columns and never requests their data even with retained read grants', async () => {
  const root = await render({
    ...FAKE_ADMIN,
    modules: [],
    permissions: FAKE_ADMIN.permissions.filter(permission => permission !== 'insights.visitors'),
  });
  await answer(sent(CONTENT)[0], CONTENT_SUMMARY);
  await answer(sent(MEDIA)[0], MEDIA_SUMMARY);
  expect(kpiHeadings(root)).not.toContain('Contact requests');
  expect(texts(root, 'bx-admin-recent-card .list-label')).not.toContain('Contact requests');
  expect(root.querySelector('bx-admin-recent-card a[href^="/contact/requests"]')).toBeNull();
  expect(sent(CONTACT_LIST)).toHaveLength(0);
  expect(sent(USAGE)).toHaveLength(0);
  expect(root.querySelector('bx-statistics-tile')).toBeNull();
});
it('shows an administrator every tile with numbers and links to the filtered lists', async () => {
  const root = await render(FAKE_ADMIN);

  expect(kpiHeadings(root)).toEqual([
    'Content',
    'Media',
    'Contact requests',
    'Outbox',
    'E-mail',
    'System status',
    'Recent activity',
    'Website usage',
  ]);
  const contact = week();

  expect(contact).toHaveLength(1);
  expect(contact[0]?.request.params.get('status')).toBe('new');
  expect(contact[0]?.request.params.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const from = contact[0]?.request.params.get('from') ?? '';

  await answer(sent(CONTENT)[0], CONTENT_SUMMARY);
  await answer(contact[0], { ...PAGE, total: 3 });
  await answer(newest()[0], PAGE);
  await answer(sent(OUTBOX)[0], { items: [], total: 2, page: 1, pages: 1 });
  await answer(sent(MEDIA)[0], MEDIA_SUMMARY);

  expect(stats(root, 0)).toEqual([
    'Published 4',
    'Draft 2',
    'Scheduled 0',
    'Expired 6',
    'Not placed 1',
    'Published 9',
    'Draft 3',
    'Scheduled 5',
    'Expired 0',
  ]);
  expect(hrefs(root, 0)).toEqual([
    '/content/pages?status=published',
    '/content/pages?status=draft',
    '/content/pages?status=scheduled',
    '/content/pages?status=expired',
    '/content/pages?notPlaced=1',
    '/content/posts?status=published',
    '/content/posts?status=draft',
    '/content/posts?status=scheduled',
    '/content/posts?status=expired',
  ]);
  expect(stats(root, 2)).toEqual(['New 7', 'Read, not done 1', 'New in 7 days 3']);
  expect(hrefs(root, 2)).toEqual([
    '/contact/requests?status=new',
    '/contact/requests?status=read',
    `/contact/requests?status=new&from=${from}`,
  ]);
  expect(stats(root, 3)).toEqual(['Failed 2']);
  expect(hrefs(root, 3)).toEqual(['/email/outbox?sending=failed']);
  expect(stats(root, 1)).toEqual(['Files 12', 'Storage used 3 MB', 'Not released 5']);
  expect(texts(root, 'bx-admin-recent-card .entry .name')).toEqual([
    'About us',
    'team.jpg',
    'Mila Novak',
    'Jonas Weber',
  ]);
  expect(
    find(root, 'bx-admin-recent-card a[href="/contact/requests/a1"]').getAttribute('href'),
  ).toBe('/contact/requests/a1');
  expect(root.querySelector('bx-admin-recent-card a[href="/content/c1"]')).not.toBeNull();
  expect(sent(USAGE)).toHaveLength(1);
  expect(kpiHeadings(root).at(-1)).toBe('Website usage');
});

it('shows editorial staff content, outbox, media and recent activity, but no contact or mail account tile', async () => {
  const root = await render(FAKE_EDITORIAL);

  expect(kpiHeadings(root)).toEqual([
    'Content',
    'Media',
    'Outbox',
    'Recent activity',
    'Website usage',
  ]);
  expect(sent(CONTENT)).toHaveLength(1);
  expect(sent(MEDIA)).toHaveLength(1);
  expect(sent(OUTBOX)).toHaveLength(1);
  expect(sent(CONTACT_LIST)).toHaveLength(0);
  expect(sent(MAIL)).toHaveLength(0);
  http.expectNone('/api/newsletter/lists');
  expect(sent(NEWSLETTER_LISTS)).toHaveLength(0);
});

it('shows the contact service its requests and outbox only, and never asks for content, media or the mail account', async () => {
  const root = await render(FAKE_CONTACT);

  expect(kpiHeadings(root)).toEqual(['Contact requests', 'Outbox', 'Recent activity']);
  expect(sent(OUTBOX)).toHaveLength(1);
  expect(sent(CONTENT)).toHaveLength(0);
  expect(sent(MEDIA)).toHaveLength(0);
  expect(sent(MAIL)).toHaveLength(0);
  http.expectNone('/api/newsletter/lists');
  expect(sent(NEWSLETTER_LISTS)).toHaveLength(0);
});
