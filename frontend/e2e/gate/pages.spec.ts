import { randomUUID } from 'node:crypto';

import { expect, request } from '@playwright/test';

import type { AdminNavigation } from '../../libs/core/contexts/content/api/navigation';
import { gotoHydrated } from '../helpers/browser';
import { runConsole, sql } from '../helpers/native';
import { enterFromWebsite, navigateIn, REAL_ADMIN, SITE_ORIGIN } from '../helpers/real-admin';

import {
  GATE_REQUEST_TIMEOUT_MS,
  gateBrowserAudit,
  withGateAccount,
  withGateEntries,
  withGateFinalizer,
} from './fixtures';
import { gateCase, test } from './test';

gateCase('G6', () => {
  test('G6 Structure saves a Group and child content, publishes and opens its nested SSR address', async ({
    gateCleanup,
    page,
  }) => {
    const audit = gateBrowserAudit({ '/api/me': 401 }, page.context());
    page.on('console', message => {
      if (message.type() === 'error') audit.console(message.text(), message.location().url);
    });
    page.on('response', response => audit.response(response.url(), response.status()));
    await withGateFinalizer(
      async () => {
        await withGateAccount(
          'ROLE_ADMIN',
          {
            create: email => {
              try {
                return runConsole('app:admin:create', email);
              } catch {
                throw new Error('Gate account console creation failed');
              }
            },
            assign: (email, role) => {
              sql(
                'UPDATE app_user SET profiles = ? WHERE email = ?',
                JSON.stringify([role]),
                email,
              );
            },
            read: email =>
              sql('SELECT status, profiles FROM app_user WHERE email = ?', email).map(row => ({
                status: row['status'],
                profiles: row['profiles'],
              })),
            remove: email => {
              sql('DELETE FROM app_user WHERE email = ?', email);
            },
          },
          async account => {
            await enterFromWebsite(page);
            const login = page.locator('bx-admin-login');
            try {
              await login.locator('input[type="email"]').fill(account.email);
              await login.locator('input[type="password"]').fill(account.password);
              await login.locator('button[type="submit"]').click();
            } catch {
              // Playwright fill errors can quote credentials in their call log.
              throw new Error('Gate sign-in form interaction failed');
            }
            await expect(page.locator('main h1')).toHaveText('Dashboard');
            const cleanup = await request.newContext({
              timeout: GATE_REQUEST_TIMEOUT_MS,
              storageState: await page.context().storageState(),
            });
            const anonymous = await request.newContext({
              timeout: GATE_REQUEST_TIMEOUT_MS,
            });
            await withGateFinalizer(
              async () => {
                const suffix = randomUUID();
                const groupName = 'Editorial ' + suffix;
                const pageName = 'Welcome ' + suffix;
                const address = `editorial-${suffix}/welcome-${suffix}`;
                const title = 'A published Gate page';
                const body = 'This nested page was written and published through the real editor.';
                const endpoint = new URL('/api/admin/pages', REAL_ADMIN).href;
                await withGateEntries(
                  [groupName, pageName],
                  {
                    read: async () => {
                      const response = await cleanup.get(endpoint);
                      expect(response.status()).toBe(200);
                      return response.json() as Promise<AdminNavigation>;
                    },
                    removeContent: async id => {
                      const response = await cleanup.delete(
                        new URL('/api/admin/blog/posts/' + id, REAL_ADMIN).href,
                        {
                          headers: {
                            Origin: SITE_ORIGIN,
                            'Content-Type': 'application/json',
                          },
                        },
                      );
                      expect(response.status()).toBe(204);
                    },
                    remove: async (id, state) => {
                      const response = await cleanup.delete(endpoint + '/' + id, {
                        headers: {
                          Origin: SITE_ORIGIN,
                          'Content-Type': 'application/json',
                        },
                        params: {
                          revision: String(state.revision),
                          routesRevision: state.routesRevision ?? '',
                          confirm: 'true',
                          confirmPaths: 'true',
                          confirmMembershipRemoval: 'true',
                        },
                      });
                      expect(response.status()).toBe(204);
                    },
                  },
                  async () => {
                    await navigateIn(page, 'Content', 'Structure');
                    const workspace = page.locator('bx-admin-navigation');
                    await page
                      .locator('.page-header')
                      .getByRole('button', { name: 'Add entry', exact: true })
                      .click();
                    const form = workspace.locator('.entry-form');
                    await form.getByLabel('Page type', { exact: true }).selectOption('group');
                    await form.getByLabel('Label', { exact: true }).fill(groupName);
                    await workspace.getByRole('button', { name: 'Save', exact: true }).click();
                    await expect(
                      workspace.locator('.entry-row').filter({ hasText: groupName }),
                    ).toBeVisible();
                    await workspace.getByRole('button', { name: 'Cancel', exact: true }).click();
                    await page
                      .locator('.page-header')
                      .getByRole('button', { name: 'Add entry', exact: true })
                      .click();
                    await form.getByLabel('Label', { exact: true }).fill(pageName);
                    await expect(form.getByLabel('Slug', { exact: true })).toHaveValue(
                      'welcome-' + suffix,
                    );
                    const parent = form.getByLabel('Parent entry', {
                      exact: true,
                    });
                    const groupId = await parent
                      .getByRole('option', { name: groupName, exact: true })
                      .getAttribute('value');
                    if (!groupId) throw new Error('The saved Group is missing from parent choices');
                    await parent.selectOption(groupId);
                    await workspace.getByRole('button', { name: 'Save', exact: true }).click();
                    await expect(workspace.getByRole('status').first()).toHaveText('Pages saved.');
                    await workspace
                      .getByRole('link', { name: 'Edit content', exact: true })
                      .click();
                    const content = page.locator('bx-admin-blog-editor');
                    await content.getByLabel('Title', { exact: true }).fill(title);
                    await content
                      .getByLabel('Short description', { exact: true })
                      .fill('An editor publication journey');
                    await content
                      .locator('bx-blog-body-editor textarea')
                      .fill('## A real nested page\n\n' + body);
                    const savedContent = page.waitForResponse(
                      response =>
                        /^\/api\/admin\/blog\/posts\/[^/]+$/.test(
                          new URL(response.url()).pathname,
                        ) && response.request().method() === 'PUT',
                    );
                    await content.getByRole('button', { name: 'Save', exact: true }).click();
                    expect((await savedContent).status()).toBe(200);
                    await expect(content.locator('.editor-toolbar').getByRole('status')).toHaveText(
                      'Content saved.',
                    );
                    // Dynamic routes render per request; CSP sends private, no-store, including this draft 404.
                    const draft = await anonymous.get(new URL('/en/' + address, SITE_ORIGIN).href);
                    expect(draft.status()).toBe(404);
                    expect(draft.headers()['cache-control']).toContain('no-store');
                    await content
                      .locator('bx-language-strip li[lang="en"]')
                      .getByRole('button', { name: /^Publish/ })
                      .click();
                    await expect(
                      content
                        .getByRole('region', {
                          name: 'Publication',
                          exact: true,
                        })
                        .locator('bx-badge'),
                    ).toHaveText('Published');
                    const saved = await cleanup.get(endpoint);
                    expect(saved.status()).toBe(200);
                    const state = (await saved.json()) as AdminNavigation;
                    const entries = state.items.filter(entry => entry.labels.en === pageName);
                    expect(entries).toHaveLength(1);
                    expect(entries[0]?.parentId).toBe(groupId);
                    expect(state.items.find(entry => entry.id === groupId)?.labels.en).toBe(
                      groupName,
                    );
                    const placed = state.pages?.filter(entry => entry.ownerId === entries[0]?.id);
                    expect(placed).toHaveLength(1);
                    expect(placed?.[0]?.paths.en).toBe(address);
                    expect(placed?.[0]?.contentId).toEqual(expect.any(String));
                    const publicUrl = new URL('/en/' + address, SITE_ORIGIN).href;
                    const response = await gotoHydrated(page, publicUrl);
                    expect(response?.status()).toBe(200);
                    const html = await response?.text();
                    expect(html).toContain('ng-server-context="ssr"');
                    expect(html).toMatch(/<h1\b[^>]*>\s*A published Gate page\s*<\/h1>/);
                    expect(html).toContain('<p>' + body + '</p>');
                    await expect(page).toHaveURL(publicUrl);
                    await expect(
                      page.getByRole('heading', {
                        level: 1,
                        name: title,
                        exact: true,
                      }),
                    ).toBeVisible();
                    await expect(page.locator('bx-rich-text')).toContainText(body);
                  },
                  gateCleanup,
                );
              },
              () =>
                withGateFinalizer(
                  () => cleanup.dispose(),
                  () => anonymous.dispose(),
                ),
              gateCleanup,
            );
          },
          gateCleanup,
        );
      },
      () => audit.verify(),
      gateCleanup,
    );
  });
});
