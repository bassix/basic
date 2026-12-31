import { createHash } from 'node:crypto';

import { expect, request } from '@playwright/test';

import { gotoHydrated } from '../helpers/browser';
import { visitor } from '../helpers/contact';
import { runConsole, sql } from '../helpers/native';
import { inbox, mailPart } from '../helpers/smtp4dev';

import {
  GATE_REQUEST_TIMEOUT_MS,
  withGateNewsletterCleanup,
  withGateFinalizer,
  waitForContactDelivery,
} from './fixtures';
import { newsletterConfirmationLink } from './newsletter-link';
import { gateCase, test } from './test';

gateCase('G9', () => {
  test('G9 Delivered newsletter link stays pending on GET and confirms consent only through its button', async ({
    browser,
    baseURL,
    gateCleanup,
  }) => {
    if (!baseURL) throw new Error('Gate requires the production E2E_BASE_URL');
    const origin = new URL(baseURL).origin;
    const api = process.env['E2E_API_URL'] ?? 'http://127.0.0.1:10201';
    const mailer = process.env['E2E_MAILER_URL'];
    if (!mailer) throw new Error('Gate requires its isolated mail sink');
    const email = visitor('gate-newsletter');
    const subscribers = (): Record<string, unknown>[] =>
      sql(
        'SELECT id, status, locale, text_version, confirm_hash IS NOT NULL AS has_token, confirmed_at IS NOT NULL AS confirmed FROM newsletter_subscriber WHERE email = ?',
        email,
      );
    const intents = (): Record<string, unknown>[] =>
      sql(
        'SELECT id, record_id, status, occasion, role, address FROM mail_intent WHERE address = ?',
        email,
      );
    expect(
      sql(
        'SELECT COUNT(*) AS ready FROM mail_account WHERE smtp_host = ? AND smtp_verified = 1 AND smtp_activated = 1 AND paused = 0',
        new URL(mailer).hostname,
      ),
    ).toEqual([{ ready: 1 }]);
    const lists = sql('SELECT id, list_key FROM newsletter_list WHERE is_public = 1');
    expect(lists).toHaveLength(1);
    expect(lists[0]?.['list_key']).toBe('newsletter');

    // Registered before submission: find a committed subscriber even if its response was lost.
    gateCleanup(async () => {
      const rows = subscribers();
      if (rows.length > 1) throw new Error('Ambiguous Gate subscriber ownership');
      const id = rows[0]?.['id'];
      if (!id) return;
      if (typeof id !== 'string') throw new Error('Invalid Gate subscriber ownership');
      const ownedIntents = intents().map(row => String(row['id']));
      await withGateNewsletterCleanup(
        {
          api,
          deadline: () => gateCleanup.deadline?.() ?? 0,
          context: () =>
            request.newContext({
              timeout: GATE_REQUEST_TIMEOUT_MS,
              extraHTTPHeaders: { Origin: origin },
            }),
          sessions: {
            exists: session =>
              sql('SELECT sess_id FROM app_session WHERE sess_id = ?', session).length > 0,
            remove: session => {
              sql('DELETE FROM app_session WHERE sess_id = ?', session);
            },
          },
          accounts: {
            create: address => {
              try {
                return runConsole('app:admin:create', address);
              } catch {
                throw new Error('Gate cleanup account creation failed');
              }
            },
            assign: (address, role) => {
              sql(
                'UPDATE app_user SET profiles = ? WHERE email = ?',
                JSON.stringify([role]),
                address,
              );
            },
            read: address =>
              sql('SELECT status, profiles FROM app_user WHERE email = ?', address).map(row => ({
                status: row['status'],
                profiles: row['profiles'],
              })),
            remove: address => {
              sql('DELETE FROM app_user WHERE email = ?', address);
            },
          },
        },
        async (cleanup, timeout) => {
          if (rows[0]?.['status'] !== 'trash') {
            expect(
              (
                await cleanup.post(api + '/api/admin/newsletter/subscribers/' + id + '/trash', {
                  timeout: timeout(),
                })
              ).status(),
            ).toBe(204);
          }
          // Product erasure removes memberships, consent and the stored mail content, including queued mail.
          expect(
            (
              await cleanup.delete(api + '/api/admin/newsletter/subscribers/' + id, {
                timeout: timeout(),
              })
            ).status(),
          ).toBe(204);
          expect(subscribers()).toEqual([]);
          expect(
            sql('SELECT id FROM newsletter_consent WHERE subscriber_id = ?', String(id)),
          ).toEqual([]);
          expect(
            sql('SELECT id FROM newsletter_list_member WHERE subscriber_id = ?', String(id)),
          ).toEqual([]);
          for (const mail of await inbox(timeout)) {
            if (
              ownedIntents.includes(mail.headers['x-basic-intent'] ?? '') ||
              (mail.headers['to'] ?? '').includes(email)
            ) {
              expect(
                (
                  await cleanup.delete(mailer + '/api/messages/' + mail.id, {
                    timeout: timeout(),
                  })
                ).ok(),
              ).toBe(true);
            }
          }
        },
      );
    });

    // Own the context rather than inheriting the parent's console diagnostics with token-bearing URLs.
    const context = await browser.newContext({
      baseURL,
      locale: 'en',
      colorScheme: 'light',
      viewport: { width: 1440, height: 900 },
    });
    const problems: string[] = [];
    const confirmations: string[] = [];
    gateCleanup(() =>
      withGateFinalizer(
        () => context.close(),
        () => {
          expect(problems, 'Newsletter browser errors (details redacted)').toEqual([]);
        },
      ),
    );
    context.on('requestfailed', outgoing => {
      if (outgoing.failure()?.errorText !== 'net::ERR_ABORTED') problems.push('Failed request');
    });
    context.on('request', outgoing => {
      if (new URL(outgoing.url()).pathname === '/api/newsletter/confirm')
        confirmations.push(outgoing.method());
    });
    context.on('response', response => {
      if (
        response.status() >= 400 &&
        !(response.status() === 401 && new URL(response.url()).pathname === '/api/me')
      )
        problems.push('Unexpected HTTP ' + response.status());
    });
    await context.exposeFunction('gateNewsletterCsp', () => {
      problems.push('CSP violation');
    });
    await context.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', () =>
        (window as unknown as { gateNewsletterCsp: () => void }).gateNewsletterCsp(),
      );
    });
    const page = await context.newPage();
    page.on('console', message => {
      if (
        message.type() === 'error' &&
        !(
          /^Failed to load resource: the server responded with a status of 401\b/.test(
            message.text(),
          ) && new URL(message.location().url, origin).pathname === '/api/me'
        )
      )
        problems.push('Console error');
    });
    page.on('pageerror', () => {
      problems.push('Page error');
    });
    await gotoHydrated(page, '/en');
    const section = page.locator('#newsletter');
    await section.scrollIntoViewIfNeeded();
    await section.getByLabel('E-mail address').fill(email);
    const consent = section.locator('bx-checkbox[name="consent"]');
    const textVersion = createHash('sha256')
      .update(
        (
          await consent.locator('.text').evaluate(node => {
            const copy = node.cloneNode(true) as HTMLElement;
            copy.querySelector('.marker')?.remove();
            return copy.textContent ?? '';
          })
        )
          .replace(/\s+/g, ' ')
          .trim(),
      )
      .digest('hex');
    await consent.getByRole('checkbox').check();
    await section.getByRole('button', { name: 'Subscribe', exact: true }).click();
    const success = section.locator('bx-alert');
    await expect(success).toContainText('Check your mail');
    await expect(success).toBeFocused();
    const pending = subscribers();
    expect(pending).toHaveLength(1);
    const id = String(pending[0]?.['id']);
    const state = {
      id,
      status: 'pending',
      locale: 'en',
      text_version: textVersion,
      has_token: 1,
      confirmed: 0,
    };
    expect(pending).toEqual([state]);
    const evidence = (event: string): Record<string, unknown> => ({
      event,
      purpose: 'newsletter',
      text_version: textVersion,
      locale: 'en',
      source: 'form',
    });
    const consents = (): Record<string, unknown>[] =>
      sql(
        "SELECT event, purpose, text_version, locale, source FROM newsletter_consent WHERE subscriber_id = ? AND event IN ('requested', 'confirmed') ORDER BY CASE event WHEN 'requested' THEN 1 ELSE 2 END",
        id,
      );
    expect(consents()).toEqual([evidence('requested')]);
    const mail = await waitForContactDelivery(async () => ({
      intents: intents().map(row => ({ id: String(row['id']), status: String(row['status']) })),
      mails: (await inbox()).filter(
        item =>
          (item.headers['to'] ?? '').includes(email) ||
          intents().some(row => row['id'] === item.headers['x-basic-intent']),
      ),
    }));
    expect(intents()).toEqual([
      {
        id: mail.headers['x-basic-intent'],
        record_id: 'n' + id.replaceAll('-', '') + '1',
        status: 'accepted',
        occasion: 'newsletter_confirm',
        role: 'visitor',
        address: email,
      },
    ]);
    const delivered = newsletterConfirmationLink(
      await mailPart(mail.id, 'plaintext'),
      await mailPart(mail.id, 'html'),
      origin,
    );
    // A navigation/locator error can include the secret URL in its call log; keep it out of diagnostics.
    try {
      const response = await gotoHydrated(page, delivered);
      expect(response?.status()).toBe(200);
      const clean = new URL(delivered);
      clean.pathname = clean.pathname.slice(0, clean.pathname.lastIndexOf('/'));
      expect(page.url() === delivered, 'Initial mail address is preserved').toBe(true);
      const token = new URL(delivered).pathname.split('/').at(-1) ?? '';
      expect((await response?.text())?.includes(token), 'SSR keeps the link token private').toBe(
        false,
      );
      const translated = new URL(clean);
      translated.pathname = translated.pathname.replace(/^\/en\//, '/de/');
      const menu = page.getByRole('banner').locator('bx-language-menu');
      await menu.getByRole('button').click();
      const otherLanguage = menu.locator('a[hreflang="de"]');
      await expect(otherLanguage).toHaveAttribute('href', translated.pathname);
      await otherLanguage.click();
      await expect(page).toHaveURL(translated.href);
      await menu.getByRole('button').click();
      await menu.locator('a[hreflang="en"]').click();
      await expect(page).toHaveURL(clean.href);
      const confirm = page.getByRole('button', { name: 'Confirm sign-up', exact: true });
      await expect(confirm).toBeVisible();
      expect(confirmations).toEqual([]);
      expect(subscribers()).toEqual([state]);
      expect(consents()).toEqual([evidence('requested')]);
      const [posted] = await Promise.all([
        page.waitForResponse(
          answer =>
            new URL(answer.url()).pathname === '/api/newsletter/confirm' &&
            answer.request().method() === 'POST',
        ),
        confirm.click(),
      ]);
      expect(posted.status()).toBe(204);
      await expect(page.locator('bx-newsletter-token-page').getByRole('status')).toContainText(
        'Your address is confirmed',
      );
      expect(confirmations).toEqual(['POST']);
      expect(subscribers()).toEqual([
        { ...state, status: 'confirmed', has_token: 0, confirmed: 1 },
      ]);
      expect(consents()).toEqual([evidence('requested'), evidence('confirmed')]);
      expect(sql('SELECT list_id FROM newsletter_list_member WHERE subscriber_id = ?', id)).toEqual(
        [{ list_id: lists[0]?.['id'] }],
      );
    } catch {
      throw new Error('Gate delivered-link confirmation failed (details redacted)');
    }
  });
});
