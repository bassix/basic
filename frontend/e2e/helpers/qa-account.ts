/// <reference types="node" />
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { type Page, expect } from '@playwright/test';

import { type AdminAccount } from './admin';
import { enterFromWebsite } from './real-admin';

/** Read only when evidence is requested. Never include parsed data in errors, logs or process arguments. */
export function qaAccount(): AdminAccount {
  const environment = process.env['UX_EVIDENCE_ENV'] ?? 'local';
  if (!['local', 'local-native', 'dev', 'stage'].includes(environment))
    throw new Error('UX evidence is allowed only in local, dev or stage.');
  try {
    const file =
      process.env['QA_ACCOUNTS_FILE'] ?? join(__dirname, '..', '..', '..', '.accounts.json');
    if ((statSync(file).mode & 0o077) !== 0) throw new Error();
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!value || typeof value !== 'object') throw new Error();
    const data = value as Record<string, unknown>;
    if (data['version'] !== 1 || !Array.isArray(data['accounts'])) throw new Error();
    const account = (data['accounts'] as unknown[]).find((candidate: unknown) => {
      if (!candidate || typeof candidate !== 'object') return false;
      const row = candidate as Record<string, unknown>;
      return (
        row['environment'] === environment &&
        typeof row['role'] === 'string' &&
        ['admin', 'role_admin'].includes(row['role'].toLowerCase())
      );
    }) as Record<string, unknown> | undefined;
    if (
      !account ||
      typeof account['username'] !== 'string' ||
      !account['username'] ||
      typeof account['password'] !== 'string' ||
      !account['password']
    )
      throw new Error();
    return { email: account['username'], password: account['password'] };
  } catch {
    throw new Error(
      'No valid QA administrator is configured for the selected evidence environment.',
    );
  }
}

/** Fill without secret-bearing locator call logs; evidence mode also disables Playwright tracing and video. */
export async function signInQa(page: Page, account: AdminAccount): Promise<void> {
  await enterFromWebsite(page);
  await page.locator('bx-admin-login').evaluate((form, credentials) => {
    const email = form.querySelector<HTMLInputElement>('input[type=email]');
    const password = form.querySelector<HTMLInputElement>('input[type=password]');
    if (!email || !password) throw new Error('Sign-in controls are unavailable.');
    email.value = credentials.email;
    email.dispatchEvent(new Event('input', { bubbles: true }));
    password.value = credentials.password;
    password.dispatchEvent(new Event('input', { bubbles: true }));
  }, account);
  await page.locator('bx-admin-login button[type=submit]').click();
  await expect(page.locator('bx-admin-login')).toHaveCount(0);
  await expect(page.locator('main h1')).not.toBeEmpty();
}
