import { type APIRequestContext, expect, type Locator, type Page } from '@playwright/test';

import { expectNoAxeViolations, setScheme } from '../helpers/axe';
import { gotoHydrated } from '../helpers/browser';
import { sql } from '../helpers/native';
import { API, createAdmin, REAL_ADMIN, SITE_ORIGIN } from '../helpers/real-admin';

/** Continues the moderation journey with a real customer session on the same isolated post. */
export async function customerCommentJourney(
  page: Page,
  staffPage: Page,
  staff: APIRequestContext,
  post: string,
  marker: string,
  parent: string,
): Promise<void> {
  const account = createAdmin('customer-' + marker);
  const message = 'Private customer comment ' + marker;
  const previous = await staff.get(API + '/api/admin/modules');
  const modules = (await previous.json()) as { id: string; active: boolean; available: boolean }[];
  const customers = modules.find(module => module.id === 'customers');
  expect(customers?.available).toBe(true);
  const id = String(sql('SELECT id FROM app_user WHERE email = ?', account.email)[0]?.['id']);
  sql(
    'UPDATE app_user SET profiles = ?, display_name = ? WHERE id = ?',
    '["ROLE_CUSTOMER"]',
    null,
    id,
  );

  try {
    expect(
      (
        await staff.put(API + '/api/admin/modules/customers', {
          data: { active: true, confirmed: true, confirmPrivacy: true },
        })
      ).status(),
    ).toBe(200);
    await gotoHydrated(page, SITE_ORIGIN + '/en/references');
    let comments = page.locator('bx-comments');
    await comments.scrollIntoViewIfNeeded();
    await expect(comments.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
    await comments.getByRole('link', { name: 'Sign in', exact: true }).click();
    const login = page.locator('bx-customer-sign-in');
    await login.getByRole('textbox', { name: 'E-mail address', exact: true }).fill(account.email);
    await login.getByLabel('Password').fill(account.password);
    await login.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.locator('bx-account-details')).toBeVisible();
    await gotoHydrated(page, SITE_ORIGIN + '/en/references');
    comments = page.locator('bx-comments');
    await comments.scrollIntoViewIfNeeded();
    const replyCount = await comments.locator('.reply-action').count();
    expect(replyCount).toBeGreaterThan(0);
    await expect(comments.getByLabel(/^\s*E-mail address\b/)).toHaveCount(0);
    await comments.getByLabel(/^\s*Name\b/).fill('Comment-only nickname');
    await comments.getByLabel(/^\s*Comment\b/).fill(message);
    const receipt = page.waitForResponse(
      response => new URL(response.url()).pathname === '/api/account/comments',
    );
    await comments.getByRole('button', { name: 'Send comment', exact: true }).click();
    expect((await receipt).status()).toBe(202);
    await expect(comments.locator('.success')).toBeFocused();
    await expect(comments.locator('.reply-action')).toHaveCount(replyCount);
    const row = sql(
      'SELECT post_id,account_id,author_email,author_name,status FROM post_comment WHERE message = ?',
      message,
    )[0];
    expect(row).toMatchObject({
      post_id: post,
      account_id: id,
      author_email: null,
      author_name: 'Comment-only nickname',
      status: 'pending',
    });
    expect(
      sql('SELECT display_name FROM app_user WHERE id = ?', id)[0]?.['display_name'],
    ).toBeNull();
    expect(await comments.textContent()).not.toContain(message);
    const exported = await page.request.get('/api/account/export');
    expect(exported.status()).toBe(200);
    const data = (await exported.json()) as { comments: { text: string; published: boolean }[] };
    expect(
      data.comments.map(comment => ({ text: comment.text, published: comment.published })),
    ).toEqual([{ text: message, published: false }]);
    await comments
      .locator('.thread')
      .filter({ has: page.getByText(`Private pending comment ${marker},`, { exact: false }) })
      .getByRole('button', { name: 'Reply', exact: true })
      .click();
    const replyForm = comments.locator('.reply-form');
    await expect(replyForm.getByLabel(/^\s*Comment\b/)).toBeEmpty();
    await expect(replyForm.getByLabel(/^\s*Name\b/)).toBeEmpty();
    await replyForm.getByLabel(/^\s*Name\b/).fill('Comment-only nickname');
    const replyMessage = 'Customer reply without reloading ' + marker;
    await replyForm.getByLabel(/^\s*Comment\b/).fill(replyMessage);
    const replyReceipt = page.waitForResponse(
      response => new URL(response.url()).pathname === '/api/account/comments',
    );
    await replyForm.getByRole('button', { name: 'Send comment', exact: true }).click();
    expect((await replyReceipt).status()).toBe(202);
    await expect(comments.locator('.success')).toBeFocused();
    await expect(replyForm).toHaveCount(0);
    await expect(comments.locator('.reply-action')).toHaveCount(replyCount);
    expect(
      sql('SELECT parent_id, status FROM post_comment WHERE message = ?', replyMessage),
    ).toEqual([{ parent_id: parent, status: 'pending' }]);
    await comments.getByRole('button', { name: 'Write another comment', exact: true }).click();
    await expect(comments.getByLabel(/^\s*Comment\b/)).toBeEmpty();
    await expect(comments.locator('.reply-form')).toHaveCount(0);
    const name = '李'.repeat(100);
    sql('UPDATE app_user SET display_name = ? WHERE id = ?', name, id);
    await page.reload();
    await expect(comments).toContainText(`Commenting as ${name}`);
    await expect(comments.getByLabel(/^\s*Name\b/)).toHaveCount(0);
    await expect(comments.getByRole('link', { name: 'Change name' })).toHaveAttribute(
      'href',
      '/en/account/profile',
    );
    await expectNoAxeViolations(page, 'customer comment form', { include: ['bx-comments'] });
    const namedMessage = 'Complete account name ' + marker;
    await comments.getByLabel(/^\s*Comment\b/).fill(namedMessage);
    const namedReceipt = page.waitForResponse(
      response => new URL(response.url()).pathname === '/api/account/comments',
    );
    await comments.getByRole('button', { name: 'Send comment', exact: true }).click();
    expect((await namedReceipt).status()).toBe(202);
    const named = sql('SELECT id,author_name FROM post_comment WHERE message = ?', namedMessage)[0];
    expect(named?.['author_name']).toBe(name);
    const commentId = String(named?.['id']);
    expect(
      (
        await staff.post(API + '/api/admin/comments/bulk', {
          data: { action: 'approve', items: [{ id: commentId, status: 'pending' }] },
        })
      ).status(),
    ).toBe(200);
    sql('UPDATE app_user SET display_name = ? WHERE id = ?', 'Later customer name', id);
    await page.reload();
    await staffPage.goto(
      new URL(`comments?view=approved&post=${post}&search=${marker}`, REAL_ADMIN).href,
    );
    const publicName = comments
      .locator('bx-comment')
      .filter({ hasText: namedMessage })
      .locator('.name');
    const adminName = staffPage.locator(`.author-name[data-comment-id="${commentId}"]:visible`);
    for (const width of [390, 1024, 1440, 3840]) {
      await page.setViewportSize({ width, height: 1000 });
      await staffPage.setViewportSize({ width, height: 1000 });
      for (const scheme of ['light', 'dark'] as const) {
        await setScheme(page, scheme);
        await staffPage
          .context()
          .addCookies([{ name: 'bx_scheme', value: scheme, url: REAL_ADMIN }]);
        await staffPage.reload();
        await expectCompleteName(publicName, name);
        await expectCompleteName(adminName, name);
      }
    }
    expect(
      (
        await page.request.post('/api/logout', { headers: { Origin: SITE_ORIGIN }, data: {} })
      ).status(),
    ).toBe(204);
    await page.reload();
    await expect(comments.getByLabel(/^\s*E-mail address\b/)).toBeVisible();
  } finally {
    sql('DELETE FROM post_comment WHERE account_id = ?', id);
    sql('DELETE FROM app_user WHERE id = ?', id);
    expect(
      (
        await staff.put(API + '/api/admin/modules/customers', {
          data: { active: customers?.active ?? false, confirmed: true, confirmPrivacy: true },
        })
      ).status(),
    ).toBe(200);
  }
}

async function expectCompleteName(element: Locator, name: string): Promise<void> {
  await expect(element).toBeVisible();
  await expect(element).toHaveText(name);
  expect(
    await element.evaluate(node => {
      const style = getComputedStyle(node);
      return (
        node.scrollWidth <= node.clientWidth &&
        style.whiteSpace !== 'nowrap' &&
        style.textOverflow !== 'ellipsis'
      );
    }),
  ).toBe(true);
}
