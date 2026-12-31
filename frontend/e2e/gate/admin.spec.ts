import { type Browser, type Page, expect } from '@playwright/test';

import type { AdminAccount } from '../helpers/admin';
import { gotoHydrated } from '../helpers/browser';
import { runConsole, sql } from '../helpers/native';
import { publicTranslation } from '../helpers/public-translations';
import { REAL_ADMIN, enterFromWebsite, expectAdminCsp, navigateIn } from '../helpers/real-admin';

import {
  type GateCleanup,
  withGateFinalizer,
  gateBrowserAudit,
  withGateAccount,
  withTermsRestore,
} from './fixtures';
import { gateCase, test } from './test';

const accounts = {
  // Use the existing console helper without createAdmin's persistent credential log.
  create: (email: string): string => {
    try {
      return runConsole('app:admin:create', email);
    } catch {
      // A subprocess error can carry stdout, including a just-generated password.
      throw new Error('Gate account console creation failed');
    }
  },
  assign: (email: string, role: string): void => {
    sql('UPDATE app_user SET profiles = ? WHERE email = ?', JSON.stringify([role]), email);
  },
  read: (email: string): { status: unknown; profiles: unknown }[] =>
    sql('SELECT status, profiles FROM app_user WHERE email = ?', email).map(row => ({
      status: row['status'],
      profiles: row['profiles'],
    })),
  remove: (email: string): void => {
    sql('DELETE FROM app_user WHERE email = ?', email);
  },
};

/** A context owned by one case, with strict monitoring installed before its first page/navigation. */
async function withPage(
  browser: Browser,
  allowed: Readonly<Record<string, number>>,
  work: (page: Page, audit: ReturnType<typeof gateBrowserAudit>) => Promise<void>,
  defer: GateCleanup,
): Promise<void> {
  const context = await browser.newContext({
    locale: 'en',
    colorScheme: 'light',
    viewport: { width: 1440, height: 900 },
  });
  const audit = gateBrowserAudit(allowed, context);
  await withGateFinalizer(
    async () => {
      await context.exposeFunction('gateCspViolation', () => audit.problem('CSP violation'));
      await context.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', () =>
          (window as unknown as { gateCspViolation: () => void }).gateCspViolation(),
        );
      });
      context.on('page', page => {
        page.on('console', message => {
          if (message.type() === 'error') audit.console(message.text(), message.location().url);
        });
        page.on('pageerror', () => audit.problem('Uncaught page error'));
      });
      context.on('response', response => {
        audit.response(response.url(), response.status());
        if (
          response.request().resourceType() === 'document' &&
          new URL(response.url()).origin === new URL(REAL_ADMIN).origin
        ) {
          try {
            expectAdminCsp(
              response.headers()['content-security-policy'] ?? '',
              'Gate admin document',
            );
          } catch {
            audit.problem('Invalid admin document CSP');
          }
        }
      });
      await work(await context.newPage(), audit);
    },
    () =>
      withGateFinalizer(
        () => context.close(),
        () => audit.verify(),
      ),
    defer,
  );
}

async function signIn(page: Page, account: AdminAccount): Promise<void> {
  await enterFromWebsite(page);
  const form = page.locator('bx-admin-login');
  try {
    await form.locator('input[type="email"]').fill(account.email);
    await form.locator('input[type="password"]').fill(account.password);
    await form.locator('button[type="submit"]').click();
  } catch {
    // Locator call logs can quote fill arguments; keep credentials out of the failure report too.
    throw new Error('Gate sign-in form interaction failed');
  }
  await expect(page.locator('main h1')).toHaveText('Dashboard');
}

gateCase('G3', () => {
  test('G3 Public sign-in opens the dashboard and logout restores anonymous access', async ({
    gateCleanup,
    browser,
  }) => {
    await withGateAccount(
      'ROLE_ADMIN',
      accounts,
      account =>
        withPage(
          browser,
          { '/api/me': 401 },
          async page => {
            await signIn(page, account);
            const me = await page.request.get(new URL('/api/me', REAL_ADMIN).href);
            expect(me.status()).toBe(200);
            expect(((await me.json()) as { profiles: unknown }).profiles).toEqual(['ROLE_ADMIN']);
            await page.getByRole('button', { name: 'Account', exact: true }).click();
            await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
            await expect(page.locator('bx-admin-login h1')).toHaveText('Sign in');
            expect((await page.request.get(new URL('/api/me', REAL_ADMIN).href)).status()).toBe(
              401,
            );
            await page.goto(REAL_ADMIN);
            await expect(page.locator('bx-admin-login h1')).toHaveText('Sign in');
            await expect(page.locator('bx-admin-dashboard')).toHaveCount(0);
          },
          gateCleanup,
        ),
      gateCleanup,
    );
  });
});

gateCase('G4', () => {
  test('G4 Contact role cannot mount or request security settings and its API refuses data', async ({
    gateCleanup,
    browser,
  }) => {
    await withGateAccount(
      'ROLE_CONTACT',
      accounts,
      account =>
        withPage(
          browser,
          { '/api/me': 401 },
          async (page, audit) => {
            audit.forbidRequests('/api/admin/settings/');
            await signIn(page, account);
            const me = await page.request.get(new URL('/api/me', REAL_ADMIN).href);
            expect(me.status()).toBe(200);
            expect(((await me.json()) as { profiles: unknown }).profiles).toEqual(['ROLE_CONTACT']);
            // The context listener already watches requests before navigation, even failed/aborted ones.
            await page.goto(new URL('settings/security', REAL_ADMIN).href);
            await expect(page.locator('main h1')).toHaveText('No access');
            await expect(page.locator('bx-settings-security')).toHaveCount(0);
            const browserSettingsRequests = (): string[] =>
              audit.requests.filter(path => path.startsWith('/api/admin/settings/'));
            expect(browserSettingsRequests()).toEqual([]);
            // This deliberate probe shares the Contact browser's cookie jar, but emits no browser request event.
            const refused = await page.request.get(
              new URL('/api/admin/settings/security', REAL_ADMIN).href,
            );
            expect(refused.status()).toBe(403);
            expect(await refused.json()).toEqual({
              type: 'about:blank',
              title: 'Forbidden',
              status: 403,
              detail: 'Access to this resource is not allowed.',
            });
            expect(browserSettingsRequests()).toEqual([]);
          },
          gateCleanup,
        ),
      gateCleanup,
    );
  });
});

gateCase('G10', () => {
  test('G10 Admin terms switch controls the English public document and disabled noindex 404', async ({
    gateCleanup,
    browser,
  }) => {
    await withGateAccount(
      'ROLE_ADMIN',
      accounts,
      account =>
        withTermsRestore(
          {
            read: () => sql('SELECT legal_terms FROM settings')[0]?.['legal_terms'],
            write: value => {
              sql('UPDATE settings SET legal_terms = ?', value);
            },
          },
          () =>
            withPage(
              browser,
              { '/api/me': 401 },
              async page => {
                // Establish an off baseline only after the original value has been captured for restoration.
                sql('UPDATE settings SET legal_terms = 0');
                await signIn(page, account);
                await navigateIn(page, 'Settings', 'Legal and privacy');
                const switchTerms = async (on: boolean): Promise<void> => {
                  const terms = page.getByRole('checkbox', {
                    name: 'Show terms and conditions',
                    exact: true,
                  });
                  await expect(terms).toBeEnabled();
                  await terms.setChecked(on);
                  const saved = page.waitForResponse(
                    response =>
                      response.request().method() === 'PATCH' &&
                      new URL(response.url()).pathname === '/api/admin/settings/legal',
                  );
                  await page
                    .locator('[data-section="settings-legal"]')
                    .getByRole('button', { name: 'Save', exact: true })
                    .click();
                  expect((await saved).status()).toBe(200);
                  await expect(
                    page.getByText('The settings were saved.', { exact: true }),
                  ).toBeVisible();
                  await expect(terms).toBeChecked({ checked: on });
                };
                await withPage(
                  browser,
                  { '/api/me': 401, '/en/terms': 404 },
                  async visitor => {
                    await gotoHydrated(visitor, '/en');
                    const link = visitor.locator('footer a[href="/en/terms"]');
                    await expect(link).toHaveCount(0);
                    await switchTerms(true);
                    await gotoHydrated(visitor, '/en');
                    await expect(link).toHaveText('Terms and conditions');
                    await link.click();
                    await expect(visitor).toHaveURL(/\/en\/terms$/);
                    await expect(
                      visitor.getByRole('heading', {
                        level: 1,
                        name: 'Terms and conditions',
                      }),
                    ).toBeVisible();
                    await expect(visitor.locator('bx-rich-text')).toContainText('Demo Studio GmbH');
                    await gotoHydrated(visitor, '/en');
                    await switchTerms(false);
                    await gotoHydrated(visitor, '/en');
                    await expect(visitor.locator('footer a[href="/en/privacy"]')).toBeVisible();
                    await expect(link).toHaveCount(0);
                    const gone = await gotoHydrated(visitor, '/en/terms');
                    expect(gone?.status()).toBe(404);
                    await expect(
                      visitor.getByRole('heading', {
                        level: 1,
                        name: 'Page not found',
                      }),
                    ).toBeVisible();
                    await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute(
                      'content',
                      'noindex',
                    );
                    await expect(visitor.locator('meta[name="description"]')).toHaveCount(1);
                    await expect(visitor.locator('meta[name="description"]')).toHaveAttribute(
                      'content',
                      publicTranslation('en', 'error.notFound.description'),
                    );
                    await expect(
                      visitor.locator('link[rel="canonical"], link[rel="alternate"]'),
                    ).toHaveCount(0);
                    await expect(link).toHaveCount(0);
                  },
                  gateCleanup,
                );
              },
              gateCleanup,
            ),
          gateCleanup,
        ),
      gateCleanup,
    );
  });
});
