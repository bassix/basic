import { expect, type Locator, type Page } from '@playwright/test';

import { type EditorPage } from '../../libs/core/contexts/content/api/admin/editor-pages';
import { test } from '../helpers/browser';
import { resetLimits } from '../helpers/native';
import { createAdmin, REAL_ADMIN, RUN, signIn } from '../helpers/real-admin';

async function addProjectBlock(body: Locator, heading: string): Promise<void> {
  await expect(body.getByRole('option', { name: 'Demo block', exact: true })).toBeAttached();
  await body.getByLabel('Block type', { exact: true }).selectOption('x-demo');
  await body.getByRole('button', { name: 'Add block', exact: true }).click();
  await body.getByRole('textbox', { name: 'Heading', exact: true }).fill(heading);
}

async function preview(page: Page, heading: string): Promise<void> {
  await expect(page.getByRole('button', { name: 'Preview page', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Preview page', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preview page', exact: true });
  await expect(dialog.locator('bx-demo-block h2')).toHaveText(heading);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).not.toBeVisible();
}

test('v4 Pages and Contents preview new and saved project blocks @starter-demo', async ({
  page,
}) => {
  resetLimits();
  await signIn(page, createAdmin('v4-project-preview'));
  await page.goto(REAL_ADMIN + 'content/pages/new');
  const editor = page.locator('bx-admin-page-editor');
  await editor.getByRole('textbox', { name: 'Title', exact: true }).fill('Project preview ' + RUN);
  await editor.getByRole('button', { name: 'New content', exact: true }).click();
  const section = editor.locator('bx-page-content-section');
  await section.getByRole('textbox', { name: 'Name', exact: true }).fill('Project section ' + RUN);
  const heading = 'Project heading ' + RUN;
  await addProjectBlock(section, heading);
  await preview(page, heading);

  const created = page.waitForResponse(
    response =>
      new URL(response.url()).pathname === '/api/admin/pages' &&
      response.request().method() === 'POST',
  );
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  const response = await created;
  expect(response.status(), await response.text()).toBe(201);
  const saved = (await response.json()) as EditorPage;
  await expect(page).toHaveURL(REAL_ADMIN + 'content/pages/' + saved.id);
  await page.reload();
  await preview(page, heading);

  const contentId = saved.contents[0]?.contentId;
  if (!contentId) throw new Error('Saved page has no content');
  let removed = ['page.write'];
  await page.route('**/api/me', async route => {
    const answer = await route.fetch();
    const body = (await answer.json()) as { permissions?: string[] };
    if (body.permissions)
      body.permissions = body.permissions.filter(permission => !removed.includes(permission));
    await route.fulfill({ response: answer, json: body });
  });
  await page.goto(REAL_ADMIN + 'content/blocks/' + contentId);
  const detail = page.locator('bx-admin-content-detail');
  await expect(detail.getByRole('textbox', { name: 'Heading', exact: true })).toHaveValue(heading);
  const spacing = await detail.locator('bx-content-body').evaluate(body => {
    const action = body.previousElementSibling?.querySelector('button');
    if (!action) throw new Error('Contents preview action is missing');
    return {
      belowAction: body.getBoundingClientRect().top - action.getBoundingClientRect().bottom,
      fieldGap: Number.parseFloat(getComputedStyle(body).rowGap),
    };
  });
  expect(spacing.fieldGap).toBeGreaterThan(0);
  expect(spacing.belowAction).toBeCloseTo(spacing.fieldGap, 0);
  await preview(page, heading);

  await page.goto(REAL_ADMIN + 'content/blocks/new');
  await detail
    .getByRole('textbox', { name: 'Name', exact: true })
    .fill('Standalone project ' + RUN);
  await addProjectBlock(detail, heading);
  await preview(page, heading);
  const contentCreated = page.waitForResponse(
    answer =>
      new URL(answer.url()).pathname === '/api/admin/contents' &&
      answer.request().method() === 'POST',
  );
  await detail.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await contentCreated).status()).toBe(201);
  await expect(page).toHaveURL(/\/content\/blocks\/(?!new(?:\?|$))[^/?]+(?:\?|$)/);
  await page.reload();
  await expect(detail.getByRole('textbox', { name: 'Heading', exact: true })).toHaveValue(heading);
  await preview(page, heading);
  removed = ['page.write', 'content.write'];
  await page.reload();
  await expect(detail.getByRole('textbox', { name: 'Heading', exact: true })).toBeDisabled();
  await expect(detail.getByRole('button', { name: 'Preview page', exact: true })).toHaveCount(0);
});
