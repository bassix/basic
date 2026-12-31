import { TestBed } from '@angular/core/testing';
import { type AdminMe, type MailAccount, ModuleState } from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';

import {
  answer,
  render as dashboard,
  http,
  kpiHeadings,
  sent,
  stats,
  update,
} from '../../../../features/admin-dashboard/dashboard-testing';
import { find } from '../../../../testing/dom';
import { HttpNewsletterListsApi, NewsletterListsApi } from '../../api';

afterEach(() => localStorage.clear());

const ACCOUNT: MailAccount = {
  id: 'a',
  version: 1,
  label: 'Primary mailbox',
  fromName: '',
  copyMode: 'none',
  paused: false,
  runtime: { mode: 'prod', route: 'account', newsletterBlockedReason: null },
  smtp: {
    host: 'smtp.example.test',
    port: 587,
    encryption: 'starttls',
    username: '',
    hasPassword: false,
    verified: true,
    activated: true,
  },
  imap: {
    host: '',
    port: 993,
    encryption: 'tls',
    username: '',
    hasPassword: false,
    verified: false,
  },
};

const MAIL = '/api/admin/mail-account';
const NEWSLETTER_LISTS = '/api/admin/newsletter/lists';

function render(account: AdminMe): Promise<HTMLElement> {
  return dashboard({ ...account, modules: account.modules?.filter(id => id !== 'contact') }, 'en', [
    { provide: NewsletterListsApi, useClass: HttpNewsletterListsApi },
  ]);
}

describe('AdminDashboard key figures', () => {
  it('does not request public newsletter lists while off and still resolves the mail tile', async () => {
    const root = await render({
      ...FAKE_ADMIN,
      modules: FAKE_ADMIN.modules?.filter(module => module !== 'newsletter'),
    });

    http.expectNone('/api/newsletter/lists');
    expect(sent(NEWSLETTER_LISTS)).toHaveLength(0);
    http.expectNone('/api/site');
    http.expectNone(MAIL);
    const status = http.expectOne(`${MAIL}?view=status`);
    await answer(status, {
      ...ACCOUNT,
      runtime: { ...ACCOUNT.runtime, newsletterBlockedReason: 'module_off' },
    });

    expect(find(root, '#bx-kpi-mail-newsletterSignUp-value bx-badge').textContent?.trim()).toBe(
      'Hidden: newsletter module off',
    );
  });

  it('does not request list data with only the mail account grant', async () => {
    const root = await render({ ...FAKE_ADMIN, permissions: ['mail.accounts.read'] });
    await answer(sent(MAIL)[0], ACCOUNT);
    http.expectNone('/api/newsletter/lists');
    http.expectNone(NEWSLETTER_LISTS);
    expect(find(root, '#bx-kpi-mail-newsletterSignUp-value bx-badge').textContent?.trim()).toBe(
      'Not checkable',
    );
  });

  it('reloads the mail offer when the shared admin module snapshot changes', async () => {
    const root = await render({
      ...FAKE_ADMIN,
      permissions: ['mail.accounts.read', 'newsletter.subscribers.read'],
      modules: [],
    });
    await answer(sent(MAIL)[0], {
      ...ACCOUNT,
      runtime: { ...ACCOUNT.runtime, newsletterBlockedReason: 'module_off' },
    });
    http.expectNone('/api/newsletter/lists');
    expect(sent(NEWSLETTER_LISTS)).toHaveLength(0);

    const modules = TestBed.inject(ModuleState);
    modules.adopt(['newsletter']);
    await update();
    await answer(sent(MAIL)[0], ACCOUNT);
    await answer(sent(NEWSLETTER_LISTS)[0], { lists: [{ public: true }], segments: [] });
    expect(find(root, '#bx-kpi-mail-newsletterSignUp-value bx-badge').textContent?.trim()).toBe(
      'Visible on the website',
    );

    modules.adopt([]);
    await update();
    http.expectNone('/api/newsletter/lists');
    expect(sent(NEWSLETTER_LISTS)).toHaveLength(0);
    await answer(sent(MAIL)[0], {
      ...ACCOUNT,
      runtime: { ...ACCOUNT.runtime, newsletterBlockedReason: 'module_off' },
    });
    const signUp = find(root, '#bx-kpi-mail-newsletterSignUp-value');
    expect(find(signUp, 'bx-badge').textContent?.trim()).toBe('Hidden: newsletter module off');
    expect(signUp.getAttribute('href')).toBe('/modules');
    http.expectNone('/api/site');
    http.verify();
  });

  it.each([
    [null, true, 'Visible on the website', '/email/settings#mail-smtp'],
    ['no_account', true, 'Hidden: no ready sender account', '/email/settings#mail-smtp'],
    ['communication_paused', true, 'Hidden: sending paused', '/email/settings#mail-policy'],
    ['newsletter_held', true, 'Hidden: bounce safety hold', '/email/delivery'],
    [null, false, 'Hidden: no public list', '/newsletter/lists'],
    ['newsletter_held', false, 'Hidden: bounce safety hold', '/email/delivery'],
  ] as const)('leads from %s with a public list %s (%s) to %s', async (...row) => {
    const [reason, hasList, text, remedy] = row;
    const root = await render(FAKE_ADMIN);

    await answer(sent(MAIL)[0], {
      ...ACCOUNT,
      runtime: { ...ACCOUNT.runtime, newsletterBlockedReason: reason },
    });
    await answer(sent(NEWSLETTER_LISTS)[0], {
      lists: hasList ? [{ public: true, names: { en: 'Public list canary' } }] : [],
      segments: [],
    });
    http.expectNone('/api/newsletter/lists');
    const link = find(root, '#bx-kpi-mail-newsletterSignUp-value');
    const badge = find(link, 'bx-badge');

    expect(find(root, '#bx-kpi-mail-newsletterSignUp').textContent?.trim()).toBe(
      'Newsletter sign-up',
    );
    expect(badge.textContent?.trim()).toBe(text);
    expect(badge.getAttribute('data-tone')).toBe(
      reason === null && hasList ? 'success' : 'warning',
    );
    expect(link.getAttribute('href')).toBe(remedy);
    expect(root.textContent).not.toContain('Public list canary');
  });

  it('does not count private lists as a public offer', async () => {
    const root = await render(FAKE_ADMIN);
    await answer(sent(MAIL)[0], ACCOUNT);
    await answer(sent(NEWSLETTER_LISTS)[0], { lists: [{ public: false }], segments: [] });
    expect(find(root, '#bx-kpi-mail-newsletterSignUp-value bx-badge').textContent?.trim()).toBe(
      'Hidden: no public list',
    );
  });

  it.each([
    { status: 404, reason: null, text: 'Hidden: no public list', tone: 'warning' },
    { status: 500, reason: null, text: 'Not checkable', tone: 'neutral' },
    { status: 500, reason: 'module_off', text: 'Hidden: newsletter module off', tone: 'warning' },
    { status: 500, reason: 'no_account', text: 'Hidden: no ready sender account', tone: 'warning' },
    {
      status: 500,
      reason: 'communication_paused',
      text: 'Hidden: sending paused',
      tone: 'warning',
    },
    { status: 500, reason: 'newsletter_held', text: 'Hidden: bounce safety hold', tone: 'warning' },
  ] as const)(
    'keeps mail statuses when the admin lists request returns $status with reason $reason',
    async ({ status, reason, text, tone }) => {
      const root = await render(FAKE_ADMIN);

      await answer(sent(MAIL)[0], {
        ...ACCOUNT,
        runtime: { ...ACCOUNT.runtime, newsletterBlockedReason: reason },
      });
      await answer(sent(NEWSLETTER_LISTS)[0], {}, status);

      expect(kpiHeadings(root)).toContain('E-mail');
      const smtp = find(root, '#bx-kpi-mail-smtp-value bx-badge');
      const imap = find(root, '#bx-kpi-mail-imap-value bx-badge');
      const newsletter = find(root, '#bx-kpi-mail-newsletterSignUp-value bx-badge');

      expect(smtp.textContent?.trim()).toBe('Verified');
      expect(smtp.getAttribute('data-tone')).toBe('success');
      expect(imap.textContent?.trim()).toBe('Not used');
      expect(imap.getAttribute('data-tone')).toBe('neutral');
      expect(newsletter.textContent?.trim()).toBe(text);
      expect(newsletter.getAttribute('data-tone')).toBe(tone);
    },
  );

  it('keeps the offer in the mail tile after both delivery statuses', async () => {
    const root = await render({
      ...FAKE_ADMIN,
      permissions: ['mail.accounts.read', 'newsletter.subscribers.read'],
    });
    await answer(sent(MAIL)[0], ACCOUNT);
    await answer(sent(NEWSLETTER_LISTS)[0], { lists: [{ public: true }], segments: [] });
    expect(stats(root, 0)).toEqual([
      'Sending (SMTP) Verified',
      'Copy to mailbox (IMAP) Not used',
      'Newsletter sign-up Visible on the website',
    ]);
  });
});
