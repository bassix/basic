import { expect } from '@playwright/test';

import { gotoHydrated } from '../helpers/browser';
import { visitor } from '../helpers/contact';
import { EMAIL, expectMasked, expectNoscriptNote, mainText } from '../helpers/masking';
import { mailRouting, sql } from '../helpers/native';
import { inbox, mailPart } from '../helpers/smtp4dev';

import { waitForContactDelivery } from './fixtures';
import { gateCase, test } from './test';

gateCase('G2', () => {
  test('G2 English footer opens masked legal SSR documents with readable hydrated contacts', async ({
    page,
    request,
  }) => {
    for (const [slug, title] of [
      ['legal-notice', 'Legal notice'],
      ['privacy', 'Privacy policy'],
    ]) {
      await gotoHydrated(page, '/en');
      await page.locator(`footer a[href="/en/${slug}"]`).click();
      await expect(page).toHaveURL(new RegExp(`/en/${slug}$`));
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      const rich = page.locator('bx-rich-text');
      await expect(rich).toContainText('Demo Studio GmbH');
      await expect(rich.locator('a[href^="mailto:"]')).toHaveText(EMAIL);
      await expect(rich.locator('a[href="tel:+492214710142"]')).toHaveText('+49 221 4710142');
      await expect(rich.locator('a[href="tel:+491515550144"]')).toHaveText('+49 151 5550144');
      await expect(rich.locator('a[href="https://wa.me/491515550143"]')).toBeVisible();
      await expect(rich).not.toContainText('Contact details require JavaScript', {
        useInnerText: true,
      });

      const response = await request.get(`/en/${slug}`, { maxRedirects: 0 });
      expect(response.status()).toBe(200);
      const html = await response.text();
      expect(html).toContain('ng-server-context="ssr"');
      expect(html).toContain('<html lang="en"');
      expect(html).toMatch(new RegExp(`<h1[^>]*>${title}</h1>`));
      expect(mainText(html)).toContain('Demo Studio GmbH');
      expect(html).toContain('<bx-contact-link');
      expect(html).not.toMatch(/href="(?:mailto:|tel:|https:\/\/wa\.me)/);
      expect(EMAIL.exec(html)?.[0] ?? null).toBeNull();
      expect(html).not.toMatch(/canary|public\.invalid|demo-studio\.invalid|555014[234]/);
      expect(mainText(html)).not.toMatch(/(?:\+|\b00)?\d(?:[\s().-]?\d){6,}/);
      expectMasked(html);
      expectNoscriptNote(html, 'en');
    }
  });
});

gateCase('G5', () => {
  test('G5 Real contact form persists one request, focuses thanks and delivers one operator mail', async ({
    page,
  }) => {
    // Fresh Gate data and its lifecycle-owned worker: no global resets, budget changes or copied hooks.
    const email = visitor('gate-contact');
    const name = 'Gate Visitor';
    const message = `Please tell me more about your offer. Synthetic Gate request ${email}.`;
    const routing = mailRouting();
    expect(routing.recipients).toHaveLength(1);
    expect(sql('SELECT contact_confirmation FROM settings')).toEqual([{ contact_confirmation: 0 }]);

    await gotoHydrated(page, '/en');
    await page.getByRole('banner').getByRole('link', { name: 'Contact', exact: true }).click();
    await expect(page).toHaveURL(/\/en\/contact$/);
    const form = page.locator('bx-contact-form');
    await form.getByLabel('Name').fill(name);
    await form.getByLabel('E-mail address').fill(email);
    await form.getByLabel('Message').fill(message);
    await expect(form.locator('input[name="consent"]')).toHaveCount(0);
    await expect(form.locator('.privacy-notice a')).toHaveAttribute('href', '/en/privacy');
    // The real form waits for its real token's minimum age before submitting.
    await form.getByRole('button', { name: 'Send message', exact: true }).click();
    await expect(page).toHaveURL(/\/en\/contact\/thanks$/, { timeout: 15_000 });
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText('Thank you!');
    await expect(heading).toBeFocused();

    const rows = sql(
      'SELECT id, name, email, message, locale FROM contact_request WHERE email = ?',
      email,
    );
    expect(rows).toHaveLength(1);
    const id = String(rows[0]?.['id']);
    expect(rows).toEqual([{ id, name, email, message, locale: 'en' }]);
    const intents = (): Record<string, unknown>[] =>
      sql('SELECT id, status, occasion, role, address FROM mail_intent WHERE record_id = ?', id);
    const mail = await waitForContactDelivery(async () => {
      const owned = intents();
      const mails = (await inbox()).filter(
        item =>
          owned.some(intent => intent['id'] === item.headers['x-basic-intent']) ||
          (item.headers['reply-to'] ?? '').includes(email) ||
          (item.headers['to'] ?? '').includes(email),
      );
      return {
        intents: owned.map(intent => ({
          id: String(intent['id']),
          status: String(intent['status']),
        })),
        mails,
      };
    });
    // Every planned intent for this request is terminal; no visitor intent can arrive later.
    expect(intents()).toEqual([
      {
        id: mail.headers['x-basic-intent'],
        status: 'accepted',
        occasion: 'contact-operator',
        role: 'operator',
        address: routing.recipients[0],
      },
    ]);
    const addresses = (header: string): string[] =>
      mail.headers[header]?.match(/[\w.+-]+@[\w.-]+/g) ?? [];
    expect(addresses('from')).toEqual([routing.from]);
    expect(addresses('to')).toEqual(routing.recipients);
    expect(addresses('reply-to')).toEqual([email]);
    expect(addresses('cc')).toEqual([]);
    expect(addresses('bcc')).toEqual([]);
    expect(`${mail.headers['from']}${mail.headers['to']}`).not.toContain(email);
    expect(await mailPart(mail.id, 'plaintext')).toContain(message);
  });
});
