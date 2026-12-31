import { randomUUID } from 'node:crypto';

import { type APIRequestContext, expect, type Locator } from '@playwright/test';

import { type AdminCommentPage } from '../../libs/core/contexts/comments/api/admin-comments';
import { expectNoAxeViolations, setScheme } from '../helpers/axe';
import { gotoHydrated, submitClosedComment, test } from '../helpers/browser';
import { expectEntriesStay } from '../helpers/bulk-bar';
import { withActiveModule } from '../helpers/modules';
import { resetLimits, sql } from '../helpers/native';
import { API, apiSession, createAdmin, REAL_ADMIN, signIn } from '../helpers/real-admin';
import { FIRST_LOCALE } from '../helpers/site-languages';

import { customerCommentJourney } from './comments-customer';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });

// The switch input is visually hidden under its track, so the user clicks the label row.
const flip = (control: Locator): Promise<void> =>
  control.locator('xpath=ancestor::label[1]').click();

// Uses the isolated v4 development fixture; project configuration must explicitly make comments available.
test('a guest sends a private comment, staff approve and reply, and the thread becomes public', {
  tag: '@starter-demo',
}, async ({ page, browser }) => {
  const marker = randomUUID();
  // One shared thread spans 13 axe scans (each waits for network idle) and 14 admin
  // reloads across the moderation and customer name checks on native dev servers.
  test.setTimeout(300_000);
  const email = `comment-${marker}@example.invalid`;
  const message = `Private pending comment ${marker}, +49 30 12345678, Private Street 42.`;
  const replyText = `Team reply ${marker}.`;
  let adminEmail = '';
  let staffApi: APIRequestContext | null = null;
  let previousActive: boolean | null = null;
  const previous = sql(`SELECT p.id, p.type, p.comments_open, p.published_at
    FROM page p JOIN page_path path ON path.page_id = p.id
    WHERE path.locale = 'en' AND path.path = 'references' AND path.current = 1`)[0];
  expect(previous, 'Load app:content:fixture on the isolated v4 demo stack.').toBeDefined();
  const post = String(previous?.['id']);
  const savedPublishedAt =
    typeof previous?.['published_at'] === 'string' ? previous['published_at'] : null;
  sql(
    'UPDATE page SET type = ?, comments_open = 1, published_at = ? WHERE id = ?',
    'post',
    '2026-12-01 10:00:00',
    post,
  );
  resetLimits();
  const staffContext = await browser.newContext();

  try {
    const admin = createAdmin('comments-' + marker);
    adminEmail = admin.email;
    staffApi = await apiSession(admin);
    const manifest = (await (await staffApi.get(API + '/api/admin/modules')).json()) as {
      id: string;
      available: boolean;
      active: boolean;
    }[];
    const module = manifest.find(row => row.id === 'comments');
    expect(module?.available, 'Make comments available in the isolated project manifest.').toBe(
      true,
    );
    previousActive = module?.active ?? false;
    const staffPage = await staffContext.newPage();
    await signIn(staffPage, admin);
    await staffPage.goto(new URL('settings/legal', REAL_ADMIN).href);
    await expect(
      staffPage.getByRole('heading', { name: 'Cookie notice', exact: true }),
    ).toBeVisible();
    if (!previousActive) {
      await expect(staffPage.locator('bx-comments-settings')).toHaveCount(0);
      await staffPage.goto(new URL('settings', REAL_ADMIN).href);
      const row = staffPage.locator('bx-settings-index tr').filter({ hasText: 'Comments' }).first();
      await expect(row).toContainText('Switch the module on');
      await expect(row.locator('a[href*="comments/settings"]')).toHaveCount(0);
      await staffPage.goto(new URL('comments/settings', REAL_ADMIN).href);
      await expect(staffPage.locator('bx-admin-unavailable')).toContainText('Switch the module on');
      await staffPage.goto(new URL('modules', REAL_ADMIN).href);
      const moduleCard = staffPage.locator('#module-comments');
      await moduleCard
        .getByRole('switch', { name: 'Switch on Comments', exact: true })
        .press('Space');
      const confirmation = staffPage.getByRole('dialog');
      await expect(confirmation).toContainText(
        'Guest e-mail addresses stay until you delete the comment.',
      );
      await confirmation.getByRole('button', { name: 'Switch on', exact: true }).click();
      await expect(confirmation).not.toBeVisible();
      await staffPage.goto(new URL('settings/legal#comments-settings-title', REAL_ADMIN).href);
    } else await staffPage.goto(new URL('comments/settings', REAL_ADMIN).href);
    await expect(staffPage).toHaveURL(/comments\/settings/);
    const endpoint = API + '/api/admin/modules/comments/settings';
    const before = (await (await staffApi.get(endpoint)).json()) as Record<string, boolean>;
    const settings = staffPage.locator('bx-comments-settings');
    await expect(
      settings.getByRole('switch', { name: 'Allow comments on new posts' }),
    ).toBeVisible();
    await expect(settings.getByLabel('Who may comment')).toBeVisible();
    await expect(
      settings.getByRole('switch', { name: 'Send an e-mail for every new comment' }),
    ).toBeVisible();

    const privacy = await page.request.get('/en/privacy');
    expect(await privacy.text()).toContain('Comments on blog posts');
    const site = await page.request.get('/api/site');
    expect(site.ok()).toBe(true);
    const publicSite = (await site.json()) as { modules: string[] };
    expect(
      publicSite.modules,
      'Enable the comments module in the isolated demo configuration.',
    ).toContain('comments');
    await gotoHydrated(page, '/en/references');
    const section = page.locator('bx-comments');
    await section.scrollIntoViewIfNeeded();
    await expect(section.getByLabel(/^\s*Name\b/)).toBeVisible();
    for (const width of [390, 1024, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const scheme of ['light', 'dark'] as const) {
        await setScheme(page, scheme);
        expect(await section.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(
          true,
        );
        await expectNoAxeViolations(page, `comments ${width} ${scheme}`, {
          include: ['bx-comments'],
        });
      }
    }
    const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
    expect(canonical).toContain('/en/references');
    await section.getByLabel(/^\s*Name\b/).fill('Guest reader');
    await section.getByLabel(/^\s*E-mail address\b/).fill(email);
    await section.getByLabel(/^\s*Comment\b/).fill(message);
    await section.getByLabel(/^\s*Comment\b/).press('Tab');
    await expect(section.getByRole('link', { name: 'Privacy policy', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(section.getByRole('button', { name: 'Send comment', exact: true })).toBeFocused();
    const sent = page.waitForResponse(
      response =>
        response.url().endsWith('/api/comments/submissions') &&
        response.request().method() === 'POST',
    );
    await page.keyboard.press('Enter');
    expect((await sent).status()).toBe(202);
    await expect(section.getByRole('status')).toContainText(
      'Thank you. We publish your comment after a check.',
    );
    await expect(section.locator('.success')).toBeFocused();
    expect(sql('SELECT status, message FROM post_comment WHERE author_email = ?', email)).toEqual([
      { status: 'pending', message },
    ]);
    const publicList = await page.request.get(`/api/comments?post=${post}&locale=en&comments=1`);
    expect(
      (await page.request.get(`/api/comments?post=${post}&locale=en&comments=999999`)).status(),
    ).toBe(404);
    const server = await page.request.get('/en/references');
    const channels = (await publicList.text()) + (await server.text());
    for (const value of [email, message]) {
      for (const encoded of [
        value,
        Buffer.from(value).toString('base64'),
        [...value].reverse().join(''),
      ]) {
        expect(channels).not.toContain(encoded);
      }
    }
    expect(
      await page.evaluate(value => {
        const entries: string[] = [];
        for (const storage of [localStorage, sessionStorage]) {
          for (let index = 0; index < storage.length; index += 1) {
            const key = storage.key(index);
            if (key !== null) entries.push(storage.getItem(key) ?? '');
          }
        }
        const stored = entries.join(' ');
        return stored.includes(value);
      }, message),
    ).toBe(false);
    await page.reload();
    await page.locator('bx-comments').scrollIntoViewIfNeeded();
    await expect(page.locator('bx-comments')).not.toContainText(message);
    expect(page.url()).not.toContain(marker);
    const comment = sql('SELECT id FROM post_comment WHERE author_email = ?', email)[0];
    const id = String(comment?.['id']);
    await staffPage.goto(new URL(`comments?post=${post}&search=${marker}`, REAL_ADMIN).href);
    const list = staffPage.locator('bx-admin-comments');
    const header = staffPage.locator('.page-header');
    await expect(list.getByText(message, { exact: true }).first()).toBeVisible();
    await list
      .locator('bx-table')
      .getByRole('button', { name: 'Approve', exact: true })
      .first()
      .click();
    await expect
      .poll(() => sql('SELECT status FROM post_comment WHERE id = ?', id)[0]?.['status'])
      .toBe('approved');
    await staffPage.goto(new URL(`comments/${id}`, REAL_ADMIN).href);
    await header.getByRole('button', { name: 'Move to trash', exact: true }).click();
    const trashConsent = staffPage.getByRole('dialog');
    expect(sql('SELECT status FROM post_comment WHERE id = ?', id)[0]?.['status']).toBe('approved');
    await trashConsent.getByRole('button', { name: 'Move to trash', exact: true }).click();
    await expect
      .poll(() => sql('SELECT status FROM post_comment WHERE id = ?', id)[0]?.['status'])
      .toBe('trash');
    await staffPage.goto(
      new URL(`comments?view=trash&post=${post}&search=${marker}`, REAL_ADMIN).href,
    );
    await expect(list).toContainText('Nothing is deleted automatically.');
    await expect(list.getByText(message, { exact: true }).first()).toBeVisible();
    await staffPage.goto(new URL(`comments/${id}?view=trash`, REAL_ADMIN).href);
    await header.getByRole('button', { name: 'Restore', exact: true }).click();
    await staffPage
      .getByRole('dialog')
      .getByRole('button', { name: 'Restore', exact: true })
      .click();
    await expect
      .poll(() => sql('SELECT status FROM post_comment WHERE id = ?', id)[0]?.['status'])
      .toBe('pending');
    await header.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect
      .poll(() => sql('SELECT status FROM post_comment WHERE id = ?', id)[0]?.['status'])
      .toBe('approved');
    const ownOption = list.getByRole('option', { name: 'My own name', exact: true });
    const staffProfile = await staffPage.request.get(API + '/api/me');
    const staffName = ((await staffProfile.json()) as { displayName: string | null }).displayName;
    await expect(ownOption).toHaveCount(staffName?.trim() ? 1 : 0);
    await list.getByLabel('Reply', { exact: true }).fill(replyText);
    await list.getByRole('button', { name: 'Publish reply', exact: true }).click();
    await expect(list.getByText(replyText, { exact: true })).toBeVisible();
    for (const width of [390, 1024, 1440]) {
      await staffPage.setViewportSize({ width, height: 1000 });
      for (const scheme of ['light', 'dark'] as const) {
        // The admin server reads the scheme cookie; its footer has no appearance menu.
        await staffContext.addCookies([{ name: 'bx_scheme', value: scheme, url: REAL_ADMIN }]);
        await staffPage.reload();
        await expect(staffPage.locator('html')).toHaveAttribute('data-scheme', scheme);
        expect(await list.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(
          true,
        );
        await expectNoAxeViolations(staffPage, `comment moderation ${width} ${scheme}`, {
          include: ['bx-admin-comments', '.page-header'],
        });
      }
    }
    await page.reload();
    await page.locator('bx-comments').scrollIntoViewIfNeeded();
    await expect(page.locator('bx-comments').getByText(message, { exact: true })).toBeVisible();
    await expect(page.locator('bx-comments').getByText(replyText, { exact: true })).toBeVisible();
    await expect(page.locator('bx-comments bx-badge').filter({ hasText: 'Team' })).toBeVisible();
    const publicReply = page.locator('bx-comments bx-comment.reply').filter({ hasText: replyText });
    expect(
      await publicReply.evaluate(element => getComputedStyle(element).borderInlineStartStyle),
    ).toBe('solid');
    const replyButton = page.locator('bx-comments .reply-action').first();
    await expect(replyButton).toBeVisible();
    const position = await replyButton.evaluate(element => {
      const button = element.getBoundingClientRect();
      const thread = element.closest('.thread')?.getBoundingClientRect();
      if (!thread) throw new Error('Reply button outside its comment thread');
      return { offset: button.left - thread.left, remaining: thread.right - button.right };
    });
    expect(Math.abs(position.offset)).toBeLessThan(1);
    expect(position.remaining).toBeGreaterThan(0);
    const noScript = await browser.newContext({ javaScriptEnabled: false });
    try {
      const noScriptPage = await noScript.newPage();
      await noScriptPage.goto(new URL('/en/references', page.url()).href);
      const noScriptComments = noScriptPage.locator('bx-comments');
      await expect(noScriptComments.locator('noscript')).toBeVisible();
      await expect(noScriptComments.locator('.placeholder')).toBeHidden();
      await expect(noScriptComments.locator('bx-skeleton:visible')).toHaveCount(0);
    } finally {
      await noScript.close();
    }
    await page.goto('/en/references?comments=999999');
    await page.locator('bx-comments').scrollIntoViewIfNeeded();
    await expect(page.locator('bx-comments')).toContainText('There are no comments on this page.');
    await page.getByRole('link', { name: 'Back to the first page of comments' }).click();
    await expect(page.locator('bx-comments h2')).toBeFocused();
    const published = await page.request.get(`/api/comments?post=${post}&locale=en&comments=1`);
    expect(await published.text()).not.toContain(email);

    await gotoHydrated(staffPage, new URL('/en/references', page.url()).href);
    const staffComments = staffPage.locator('bx-comments');
    await staffComments.scrollIntoViewIfNeeded();
    await expect(
      staffComments.getByRole('link', { name: 'Reply in the admin area' }),
    ).toBeVisible();
    await expect(staffComments.locator('bx-guest-comment-form')).toHaveCount(0);
    const staffLayout = await staffComments.locator('.admin-reply').evaluate(link => {
      const footer = link.nextElementSibling;
      const section = link.parentElement;
      if (!(footer instanceof HTMLElement) || !(section instanceof HTMLElement)) return null;
      return {
        position: getComputedStyle(link).position,
        gapDifference: Math.abs(
          footer.getBoundingClientRect().top -
            link.getBoundingClientRect().bottom -
            Number.parseFloat(getComputedStyle(section).rowGap),
        ),
      };
    });
    expect(staffLayout?.position).toBe('static');
    expect(staffLayout?.gapDifference).toBeLessThan(2);

    await customerCommentJourney(page, staffPage, staffApi, post, marker, id);

    await staffPage.goto(new URL('content/pages/' + post, REAL_ADMIN).href);
    const editor = staffPage.locator('bx-admin-page-editor');
    const postSwitch = editor
      .locator('bx-post-comment-settings')
      .getByRole('switch', { name: 'Allow comments', exact: true });
    await expect(postSwitch).toBeChecked();
    await flip(postSwitch);
    await expect(page.locator('bx-comments').getByLabel(/^\s*Name\b/)).toBeVisible();
    const closedSave = staffPage.waitForResponse(
      response =>
        new URL(response.url()).pathname === '/api/admin/pages/' + post &&
        response.request().method() === 'PUT',
    );
    await editor.getByRole('button', { name: 'Save as draft', exact: true }).click();
    expect((await closedSave).status()).toBe(200);
    const closedDraft = 'Keep this draft when the post closes';
    await page
      .locator('bx-comments')
      .getByLabel(/^\s*Name\b/)
      .fill('Late reader');
    await page
      .locator('bx-comments')
      .getByLabel(/^\s*E-mail address\b/)
      .fill(email);
    await page
      .locator('bx-comments')
      .getByLabel(/^\s*Comment\b/)
      .fill(closedDraft);
    await submitClosedComment(page, async () => {
      const refused = page.waitForResponse(
        response => new URL(response.url()).pathname === '/api/comments/submissions',
      );
      await page
        .locator('bx-comments')
        .getByRole('button', { name: 'Send comment', exact: true })
        .click();
      expect((await refused).status()).toBe(403);
      await expect(page.locator('bx-comments')).toContainText('Comments on this post are closed.');
    });
    await expect(page.locator('bx-comments').getByLabel(/^\s*Comment\b/)).toHaveValue(closedDraft);
    await expect(
      page.locator('bx-comments').getByRole('button', { name: 'Send comment', exact: true }),
    ).toBeDisabled();
    await expect(page.locator('bx-comments').getByText(message, { exact: true })).toBeVisible();
    await flip(postSwitch);
    const reopenedSave = staffPage.waitForResponse(
      response =>
        new URL(response.url()).pathname === '/api/admin/pages/' + post &&
        response.request().method() === 'PUT',
    );
    await editor.getByRole('button', { name: 'Save as draft', exact: true }).click();
    expect((await reopenedSave).status()).toBe(200);
    await page.reload();
    await expect(page.locator('bx-comments').getByLabel(/^\s*Name\b/)).toBeVisible();
    await staffPage.goto(REAL_ADMIN);
    const tile = staffPage
      .locator('bx-admin-kpi-tile')
      .filter({ has: staffPage.getByRole('heading', { name: 'Comments', exact: true }) });
    await expect(tile).toContainText('Pending');
    await expect(tile).toContainText('Approved');
    await staffPage.goto(new URL('modules', REAL_ADMIN).href);
    await staffPage
      .locator('#module-comments')
      .getByRole('switch', { name: 'Switch off Comments', exact: true })
      .press('Space');
    await staffPage
      .getByRole('dialog')
      .getByRole('button', { name: 'Switch off', exact: true })
      .click();
    await expect(staffPage.getByRole('dialog')).not.toBeVisible();
    await page.reload();
    await expect(page.locator('bx-comments')).toHaveCount(0);
    expect(sql('SELECT status FROM post_comment WHERE id = ?', id)[0]?.['status']).toBe('approved');
    await expect(
      staffPage.locator('.sidebar nav').getByRole('button', { name: 'Comments', exact: true }),
    ).toHaveCount(0);
    await staffPage.goto(new URL('settings', REAL_ADMIN).href);
    await expect(staffPage.locator('bx-settings-index a[href*="comments/settings"]')).toHaveCount(
      0,
    );
    expect(
      (
        await staffApi.put(API + '/api/admin/modules/comments', {
          data: { active: true, confirmed: true, confirmPrivacy: true },
        })
      ).status(),
    ).toBe(200);
    expect(await (await staffApi.get(endpoint)).json()).toEqual(before);
    await staffPage.goto(new URL('comments/settings', REAL_ADMIN).href);
    await expect(settings.getByRole('switch', { name: 'Allow comments on new posts' })).toBeChecked(
      { checked: before['defaultOpen'] === true },
    );
  } finally {
    if (staffApi !== null && previousActive !== null) {
      expect(
        (
          await staffApi.put(API + '/api/admin/modules/comments', {
            data: { active: previousActive, confirmed: true, confirmPrivacy: true },
          })
        ).status(),
      ).toBe(200);
    }
    await staffApi?.dispose();
    await staffContext.close();
    sql('DELETE FROM post_comment WHERE message = ? AND author_kind = ?', replyText, 'team');
    sql('DELETE FROM post_comment WHERE author_email = ?', email);
    if (adminEmail !== '') sql('DELETE FROM app_user WHERE email = ?', adminEmail);
    sql(
      'UPDATE page SET type = ?, comments_open = ?, published_at = ? WHERE id = ?',
      String(previous?.['type']),
      Number(previous?.['comments_open']),
      savedPublishedAt,
      post,
    );
  }
});

/** Two waiting comments, so the layout of the list can be measured on a stack where nobody has written one. */
const TWO_COMMENTS: AdminCommentPage = {
  total: 2,
  page: 1,
  pages: 1,
  counts: { pending: 2, approved: 0, spam: 0, trash: 0, all: 2 },
  items: [1, 2].map(n => ({
    id: `019a1281-0000-7000-8000-00000000090${String(n)}`,
    status: 'pending',
    name: `Guest ${String(n)}`,
    email: 'guest@example.invalid',
    kind: 'guest',
    accountId: null,
    message: 'Thank you for the post about the bread.',
    parentName: null,
    post: '019a1281-0000-7000-8000-000000000903',
    postTitle: 'A post with a long title that needs its room in the table',
    address: null,
    postGone: false,
    locale: FIRST_LOCALE,
    createdAt: '2026-12-20T10:00:00+00:00',
    statusAt: '2026-12-20T10:00:00+00:00',
    statusBy: null,
  })),
};

// The other lists of the administration are in layout-admin.spec.ts and content-v4.spec.ts (issue 2614).
test('the list of comments does not move its entries when they are selected', async ({ page }) => {
  const account = createAdmin('comments-still');
  const api = await apiSession(account);
  try {
    await withActiveModule(api, API, test.info(), 'comments', async () => {
      await signIn(page, account);
      await page.route(
        url => url.pathname === '/api/admin/comments',
        route =>
          route.request().method() === 'GET'
            ? route.fulfill({ json: TWO_COMMENTS })
            : route.fallback(),
      );
      await page.goto(`${REAL_ADMIN}comments?view=all`);
      await expectEntriesStay(page, 'comments');
    });
  } finally {
    await api.dispose();
  }
});
