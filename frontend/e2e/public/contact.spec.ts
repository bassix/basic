/// <reference types="node" />
import { type ChildProcess } from 'node:child_process';

import { expect, type Page, type Route } from '@playwright/test';

import { pageSegments } from '../../libs/core/i18n/src/legal-slugs';
import { gotoHydrated, test } from '../helpers/browser';
import { contactBody, formToken, postContact, ripe, visitor } from '../helpers/contact';
import { isEarlyFormBootstrap, visitWithEarlyInput } from '../helpers/early-form';
import { followHeader, headerLink, headerLinks } from '../helpers/header-link';
import { EMAIL, expectMasked, mainText } from '../helpers/masking';
import { requireModules } from '../helpers/modules';
import {
  type Budgets,
  type ContactMailSettings,
  count,
  mailRouting,
  pendingMails,
  resetLimits,
  setBudgets,
  setContactMail,
  sql,
  startWorker,
  stopWorker,
  workerRunning,
} from '../helpers/native';
import { publicTranslation } from '../helpers/public-translations';
import { API, apiSession, createAdmin } from '../helpers/real-admin';
import { ENABLED_LOCALES, FIRST_LOCALE } from '../helpers/site-languages';
import { SITE_NAME } from '../helpers/site-values';
import {
  addresses,
  clearInbox,
  inbox,
  mailPart,
  namesVisitor,
  mailsTo,
  waitForMailsTo,
  waitForReplyTo,
} from '../helpers/smtp4dev';

// The contact journeys W5 to W7 (issue #390) up to the mailbox. They need the native stack with its worker and a
// reachable smtp4dev, so the project `contact` exists only with E2E_NATIVE_MAIL=1 (docs/ci.md#mail-in-the-e2e-job).
test.describe.configure({ mode: 'default' });

let budgets: Budgets;
let worker: ChildProcess | undefined;

test.beforeAll(() => {
  if (!workerRunning()) worker = startWorker();
  // The budgets are a PHPUnit matter; here they must not end a CI run that sends mails within the hour.
  budgets = setBudgets({ budget_intake_per_hour: 1000, budget_mails_per_hour: 1000 });
});

test.afterAll(async () => {
  try {
    await stopWorker(worker);
  } finally {
    setBudgets(budgets);
  }
});

test.beforeEach(() => {
  resetLimits();
});

const home = `/${FIRST_LOCALE}`;
const contact = `${home}/${pageSegments('contact', FIRST_LOCALE).join('/')}`;
const thanks = `${home}/${pageSegments('contact/thanks', FIRST_LOCALE).join('/')}`;
const privacy = `${home}/${pageSegments('privacy', FIRST_LOCALE).join('/')}`;
const text = (key: string): string => publicTranslation(FIRST_LOCALE, key);

async function fillForm(page: Page, email: string): Promise<void> {
  const form = page.locator('bx-contact-form');
  await form.getByLabel(text('contact.form.name')).fill('Playwright Visitor');
  await form.getByLabel(text('contact.form.email')).fill(email);
  // unique content: the same client and content within 60 s is dropped (R-95-11)
  await form
    .getByLabel(text('contact.form.message'))
    .fill(`I would like to know more about your offer. Sent by the e2e suite as ${email}.`);
  await expect(form.locator('input[name="consent"]')).toHaveCount(0);
  await expect(form.locator('.privacy-notice a')).toHaveAttribute('href', privacy);
}

async function expectDelivery(email: string, confirmation: boolean): Promise<void> {
  const { from, recipients } = mailRouting();
  expect(recipients.length).toBeGreaterThan(0);
  await waitForReplyTo([email], recipients.length);
  if (confirmation) await waitForMailsTo(email, 1);
  // Check again after all intents have settled so a late duplicate cannot pass.
  await expect.poll(pendingMails, { timeout: 60_000 }).toBe(0);
  const related = (await inbox()).filter(mail => namesVisitor(mail, email));
  const operators = related.filter(mail => addresses(mail, 'reply-to').includes(email));
  expect(related).toHaveLength(recipients.length + Number(confirmation));
  expect(operators.map(mail => addresses(mail, 'to')).sort()).toEqual(
    recipients.map(address => [address]).sort(),
  );
  for (const mail of operators) {
    expect(addresses(mail, 'from')).toEqual([from]);
    expect(addresses(mail, 'reply-to')).toEqual([email]);
    expect(addresses(mail, 'cc')).toEqual([]);
  }
  const confirmations = related.filter(mail => addresses(mail, 'to').includes(email));
  expect(confirmations.map(mail => addresses(mail, 'to'))).toEqual(confirmation ? [[email]] : []);
}

for (const confirmation of [false, true]) {
  const mode = confirmation ? 'on' : 'off';
  test.describe(() => {
    let previous: ContactMailSettings | undefined;
    test.beforeAll(() => {
      previous = setContactMail({ confirmation, notifyOperator: true });
    });
    test.afterAll(() => {
      if (previous) setContactMail(previous);
    });

    test(`W5 contact with JavaScript reaches thanks and delivers mail with confirmation ${mode}`, {
      tag: '@smoke',
    }, async ({ page, request }) => {
      await requireModules(request, test.info(), ['contact']);
      const email = visitor('send');
      const rows = count('SELECT COUNT(*) FROM contact_request');

      await gotoHydrated(page, home);
      const address = await followHeader(page, contact);
      await expect(page).toHaveURL(address);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(text('contact.page.title'));
      await expect(await headerLink(page, contact)).toHaveAttribute('aria-current', 'page');
      await visitWithEarlyInput(page, page.url(), async () => {
        await fillForm(page, email);
        await page.getByRole('button', { name: text('contact.form.submit') }).click();
        await expect(page).toHaveURL(address);
      });

      // the form waits out the 3 seconds since the token arrived, then the API answers 202
      await expect(page).toHaveURL(thanks, { timeout: 15_000 });
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        text('contact.thanks.title'),
      );
      await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
      expect(count('SELECT COUNT(*) FROM contact_request')).toBe(rows + 1);
      // the navigation marks Contact on its thanks page too (#298); a button in its place marks the contact page only
      const { entry, button } = headerLinks(page, contact);
      if ((await entry.count()) > 0) await expect(entry).toHaveAttribute('aria-current', 'page');
      else await expect(button).not.toHaveAttribute('aria-current');

      // what was sent, from the memory of the tab (#481); on paper only the summary under its heading
      const summary = page.getByRole('region', { name: text('contact.summary.title') });

      await expect(summary.getByRole('definition')).toContainText([
        SITE_NAME,
        /\d{4}/,
        'Playwright Visitor',
        email,
        `Sent by the e2e suite as ${email}.`,
      ]);
      await expect(summary.locator('.consent')).toHaveCount(0);
      await expect(page.getByRole('button', { name: text('contact.summary.print') })).toBeVisible();
      await page.emulateMedia({ media: 'print' });
      await expect(summary).toBeVisible();
      for (const hidden of [
        page.getByRole('banner'),
        page.getByRole('contentinfo'),
        page.getByRole('heading', { level: 1 }),
        page.getByRole('button', { name: text('contact.summary.print') }),
        page.getByRole('link', { name: text('contact.thanks.home') }),
      ]) {
        await expect(hidden).toBeHidden();
      }
      await page.emulateMedia({ media: 'screen' });
      // gone after a reload: the page as before, without the summary and the button
      await page.reload();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        text('contact.thanks.title'),
      );
      await expect(summary).toHaveCount(0);
      await expect(page.getByRole('button', { name: text('contact.summary.print') })).toHaveCount(
        0,
      );

      await expectDelivery(email, confirmation);
    });

    test(`W6 contact without JavaScript stores the request and delivers mail with confirmation ${mode}`, async ({
      browser,
      request,
    }) => {
      await requireModules(request, test.info(), ['contact']);
      // what a visitor without JavaScript gets is the server HTML: in no language does it carry a contact value (R-95-05a)
      for (const locale of ENABLED_LOCALES) {
        const html = await (
          await request.get(`/${locale}/${pageSegments('contact', locale).join('/')}`)
        ).text();

        expect(html).toContain('ng-server-context="ssr"');
        expect(html).not.toMatch(/href="(?:mailto:|tel:|https:\/\/wa\.me)/);
        expect(html).not.toMatch(/canary-public|demo-studio\.invalid|4710142|5550143/);
        expect(EMAIL.exec(mainText(html))?.[0] ?? null).toBeNull();
        expectMasked(html);
      }

      const context = await browser.newContext({ javaScriptEnabled: false });
      const page = await context.newPage();
      const email = visitor('nojs');
      const rows = count('SELECT COUNT(*) FROM contact_request');

      try {
        await page.goto(home);
        // the note for visitors without JavaScript reads as two sentences, the second one a link (issue 293)
        // Playwright's text matchers skip noscript content, so the note is read as textContent of its paragraph
        const footer = page.getByRole('contentinfo');
        const note = footer.locator('noscript p');
        await expect(note).toHaveCount(1);
        expect((await note.textContent())?.replace(/\s+/g, ' ').trim()).toBe(
          `${text('contact.noscript')} ${text('contact.noscriptLink')}`,
        );
        await expect(
          footer.getByRole('link', { name: text('contact.noscriptLink') }),
        ).toBeVisible();
        await followHeader(page, contact);
        await expect(page.locator('form[action="/contact"]')).toBeVisible();
        expect(
          (await page.locator('main noscript').first().textContent())?.replace(/\s+/g, ' ').trim(),
        ).toBe(text('contact.noscript'));
        await fillForm(page, email);
        // the minimum time of 3 s runs from the ts0 of the server render (R-95-11)
        await ripe();
        await page.getByRole('button', { name: text('contact.form.submit') }).click();

        await expect(page).toHaveURL(thanks);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(
          text('contact.thanks.title'),
        );
        // the no-JS thanks page as before: nothing of the entries travels back from the server (#481)
        await expect(page.getByRole('region', { name: text('contact.summary.title') })).toHaveCount(
          0,
        );
        await expect(page.getByRole('button', { name: text('contact.summary.print') })).toHaveCount(
          0,
        );
        expect(count('SELECT COUNT(*) FROM contact_request')).toBe(rows + 1);
        await expectDelivery(email, confirmation);
      } finally {
        await context.close();
      }
    });

    test(`W7 contact abuse sends no mail for a honeypot or early submit with confirmation ${mode}`, async ({
      page,
      request,
    }) => {
      await requireModules(request, test.info(), ['contact']);
      const trapped = visitor('honeypot');
      const hasty = visitor('fast');
      const valid = visitor('valid');

      // Earlier sends must not land after the clearing: wait until no intent is queued or sending.
      await expect
        .poll(pendingMails, { message: 'no mail is queued or sending', timeout: 60_000 })
        .toBe(0);
      await clearInbox();

      // in the browser: the honeypot is invisible to people, a bot fills it; the visitor sees the usual thanks page
      await gotoHydrated(page, home);
      await expect(page).toHaveURL(await followHeader(page, contact));
      await fillForm(page, trapped);
      await page.locator('bx-contact-form input[name="hp"]').evaluate((input: HTMLInputElement) => {
        input.value = 'https://spam.example';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await page.getByRole('button', { name: text('contact.form.submit') }).click();
      await expect(page).toHaveURL(thanks, { timeout: 15_000 });

      // straight to the API: younger than 3 s is answered 202 like any send and stored nowhere (R-95-11)
      const early = await formToken(request);

      expect(
        (await postContact(request, contactBody(early, hasty, { locale: FIRST_LOCALE }))).status(),
      ).toBe(202);
      const regular = await formToken(request);

      await ripe();
      expect(
        (
          await postContact(request, contactBody(regular, valid, { locale: FIRST_LOCALE }))
        ).status(),
      ).toBe(202);

      await expectDelivery(valid, confirmation);
      const delivered = await inbox();
      for (const rejected of [trapped, hasty]) {
        expect(delivered.filter(mail => namesVisitor(mail, rejected))).toEqual([]);
      }
      // Even an operator mail missing Reply-To would be an unexpected delivery.
      expect(delivered).toHaveLength(mailRouting().recipients.length + Number(confirmation));
    });
  });
}

type Api = Awaited<ReturnType<typeof apiSession>>;

/** Adds public lists next to the default list the native stack provisions (#1508); returns the clean-up. */
async function addLists(api: Api, keys: readonly string[]): Promise<() => void> {
  for (const key of keys) {
    const list = await api.post(`${API}/api/admin/newsletter/lists`, {
      data: { key, names: { en: key }, public: true },
    });
    expect(list.status()).toBe(201);
  }

  return () => {
    for (const key of keys) {
      sql(
        `DELETE FROM newsletter_list_member WHERE list_id IN (SELECT id FROM newsletter_list WHERE list_key = '${key}')`,
      );
      sql(`DELETE FROM newsletter_list WHERE list_key = '${key}'`);
    }
  };
}

test('home newsletter sign-up focuses the neutral success and sends exactly one confirmation mail', {
  tag: '@starter-demo',
}, async ({ page, request }) => {
  await requireModules(request, test.info(), ['newsletter']);
  // The native stack provisions its smtp4dev sink account and the default list (#1508): no setup, the sign-up is there.
  expect(count('SELECT COUNT(*) FROM mail_account WHERE smtp_verified = 1')).toBe(1);
  const email = visitor('newsletter');
  await gotoHydrated(page, '/en');
  const section = page.locator('#newsletter');
  await section.scrollIntoViewIfNeeded();
  await section
    .getByRole('textbox', { name: 'E-mail address for the newsletter', exact: true })
    .fill(email);
  await section.getByRole('checkbox').first().check();
  const name = section.getByLabel('Name (optional)', { exact: true });
  let signups = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/api/newsletter/subscribe'))
      signups++;
  });
  for (const letter of ['𐐀', 'e\u0301']) {
    for (const entry of ['typing', 'paste']) {
      await name.clear();
      if (entry === 'typing') await name.pressSequentially(letter.repeat(120));
      else {
        await name.focus();
        // Browser text insertion uses the editing path for pasted text, without assigning input.value.
        await page.keyboard.insertText(letter.repeat(120));
      }
      await expect(name).toHaveValue(letter.repeat(120));
      await name.blur();
      await expect(name).not.toHaveAttribute('aria-invalid', 'true');
      await name.focus();
      await page.keyboard.insertText(letter);
      await section.getByRole('button', { name: 'Subscribe', exact: true }).click();
      await expect(name).toHaveValue(letter.repeat(121));
      await expect(name).toHaveAttribute('aria-invalid', 'true');
      await expect(section.locator('.error')).toContainText('at most 120 characters');
      expect(signups).toBe(0);
    }
  }
  await name.clear();
  await name.focus();
  await page.keyboard.insertText('e\u0301'.repeat(120));
  const signup = page.waitForRequest(
    request => request.method() === 'POST' && request.url().endsWith('/api/newsletter/subscribe'),
  );
  await section.getByRole('button', { name: 'Subscribe', exact: true }).click();
  expect((await signup).postDataJSON()).toMatchObject({ name: 'e\u0301'.repeat(120) });
  const success = section.locator('bx-alert');
  await expect(success).toContainText('Check your mail', { timeout: 15_000 });
  await expect(success).toBeFocused();
  const mails = await waitForMailsTo(email, 1);
  expect(await mailPart(mails[0]?.id ?? '', 'plaintext')).toContain('/newsletter/confirm/');
  await new Promise(resolve => setTimeout(resolve, 2_000));
  expect(await mailsTo(email)).toHaveLength(1);
});

// The server render shows a placeholder where the form appears after hydration; it reserves the height of the form, so
// nothing below the section jumps (#1537, CLS). One list shows no topic picker, two lists do.
for (const language of ['en', 'de']) {
  for (const extra of [[], ['offers']]) {
    const lists = extra.length + 1;
    test(`the newsletter placeholder of the ${language} start page keeps the section height through hydration with ${lists} list(s) (#1537)`, {
      tag: '@starter-demo',
    }, async ({ page, request }) => {
      await requireModules(request, test.info(), ['newsletter']);
      const api = await apiSession(createAdmin(`newsletter-shift-${language}-${lists}`));
      const clean = await addLists(api, extra);
      try {
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          let releaseScripts = (): void => undefined;
          let releaseLists = (): void => undefined;
          const scriptsReady = new Promise<void>(resolve => {
            releaseScripts = resolve;
          });
          const listsReady = new Promise<void>(resolve => {
            releaseLists = resolve;
          });
          let listRequests = 0;
          const holdScripts = async (route: Route): Promise<void> => {
            if (!isEarlyFormBootstrap(route.request().url())) await scriptsReady;
            await route.continue();
          };
          const holdLists = async (route: Route): Promise<void> => {
            listRequests += 1;
            await listsReady;
            await route.continue();
          };
          // Install both barriers before any script can run, including scripts requested after the first batch.
          await page.route('**/*.js', holdScripts);
          await page.route('**/api/newsletter/lists', holdLists);
          try {
            await page.goto(`/${language}`, { waitUntil: 'commit' });
            const host = page.locator('bx-newsletter-section');
            const section = host.locator('section');
            const height = (): Promise<number> =>
              section.evaluate(async node => {
                // fonts.ready may wait for DOMContentLoaded, which the held module scripts prevent on SSR.
                await Promise.all(
                  Array.from(node.querySelectorAll('*'), element => {
                    const style = getComputedStyle(element);
                    return document.fonts.load(
                      `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
                      element.textContent ?? ' ',
                    );
                  }),
                );
                await new Promise<void>(resolve =>
                  requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                );
                return node.getBoundingClientRect().height;
              });
            await expect(section).toBeVisible();
            await expect(host).toHaveAttribute('data-lists', String(lists));
            await expect(host.locator('.placeholder')).toBeVisible();
            // Font replacement is independent of hydration: compare all three states with their fonts ready.
            const before = await height();
            releaseScripts();
            // Hydrate the below-fold section after the eager app releases event replay and its HTTP transfer cache.
            await expect(page.locator('bx-public-layout > bx-skip-link a')).not.toHaveAttribute(
              'jsaction',
              /.*/,
            );
            await section.scrollIntoViewIfNeeded();
            await expect(host.locator('form')).toBeVisible();
            await expect.poll(() => listRequests).toBeGreaterThan(0);
            await expect(host.locator('.ph-lists bx-skeleton[data-height="action"]')).toHaveCount(
              lists > 1 ? lists : 0,
            );
            const waiting = await height();
            releaseLists();
            await expect(host.locator('bx-button button')).not.toHaveAttribute('aria-busy', 'true');
            await expect(host.locator('fieldset.lists bx-checkbox')).toHaveCount(
              lists > 1 ? lists : 0,
            );
            const after = await height();

            expect(before).toBeGreaterThan(0);
            expect(
              Math.abs(waiting - before),
              `${width} px: section height ${before} before, ${waiting} while the lists load`,
            ).toBeLessThanOrEqual(8);
            expect(
              Math.abs(after - before),
              `${width} px: section height ${before} before, ${after} after`,
            ).toBeLessThanOrEqual(8);
          } finally {
            releaseScripts();
            releaseLists();
            await page.unroute('**/*.js', holdScripts);
            await page.unroute('**/api/newsletter/lists', holdLists);
          }
        }
      } finally {
        clean();
        await api.dispose();
      }
    });
  }
}
