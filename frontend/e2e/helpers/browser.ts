import { basename } from 'node:path';

import { test as base, expect, type Locator, type Page, type Response } from '@playwright/test';

import { ownsSite, withSiteSnapshot } from './site-snapshot.ts';

/**
 * The refusals the admin session expects from the real backend (R-32-13): `GET /api/me` answers 401 to an anonymous
 * visitor, `POST /api/login` 401 or 429 to refused credentials and `POST /api/admin/users/{id}/deactivate` 409 to the
 * last active administrator. The browser logs them as failed resources; every other failed request still fails the
 * test.
 */
export const expectedRefusal = (
  text: string,
  url: string,
  contactOff = false,
  staleChunks = false,
): boolean => {
  const path = new URL(url, 'http://localhost').pathname;
  const status = /^Failed to load resource: the server responded with a status of (\d{3})\b/.exec(
    text,
  )?.[1];

  return (
    // The server e-mail previews are frames with `sandbox=""` and no scripts, by design (#1462, #1475). Playwright
    // injects its init scripts into every frame, and Chromium logs each refusal in the sandboxed ones; that is the
    // harness, not the page, so exactly this message for the two inline-document URLs is no page error.
    /^Blocked script execution in 'about:(?:srcdoc|blank)' because the document's frame is sandboxed/.test(
      text,
    ) ||
    ((status === '401' || status === '429') && /^\/api\/(?:me|login)$/.test(path)) ||
    // A slow session check closes the style guide for the moment; its fixture opens the page again (issue 3053).
    (status === '503' && /^\/[a-z]{2}\/styleguide(?:\/|$)/.test(path)) ||
    // Module gating opens the contact page while Contact is off and asserts its 404 (#2086).
    (contactOff && status === '404' && /^\/[a-z]{2}\/contact$/.test(path)) ||
    // Stale-build recovery tests deliberately answer /chunk-*.js with 404 (issue 2807).
    (staleChunks && status === '404' && /\/chunk-[\w-]+\.js$/.test(path)) ||
    // The layout canary asserts this exact API404 and the rendered missing-page state.
    (status === '404' && path === '/api/pages/en/not-a-page') ||
    // a dead invitation, reset or e-mail change link answers 410 Gone (R-32-31, A10)
    (status === '410' && /^\/api\/(?:invitations|password|account\/email)\//.test(path)) ||
    // the terms page of a visitor tab answers 404 while the administrator has switched the terms off (A11)
    (status === '404' && /^\/[a-z]{2}\/terms$/.test(path)) ||
    // a restored remembered session is asked for the password before ending the sessions of another account (#1849)
    (status === '403' && /^\/api\/admin\/users\/[^/]+\/end-sessions$/.test(path)) ||
    // C1 confirms the password before a restored remembered customer session can end another device.
    (status === '403' && /^\/api\/me\/devices\/[^/]+\/end$/.test(path)) ||
    // The response watcher below verifies this refusal is password step-up, rather than a missing right (#1877).
    (status === '403' && /^\/api\/admin\/media-folders\/[a-f0-9-]{36}$/.test(path)) ||
    // A9 deliberately supplies a wrong current password to the e-mail change form.
    (status === '422' && path === '/api/me/email') ||
    // the refused deactivation of the last active administrator (409 last_admin, R-32-34)
    (status === '409' && /^\/api\/admin\/users\/[^/]+\/deactivate$/.test(path)) ||
    // staff add a customer whose address is taken (409 customer_exists, issue 2905); the journey asserts the message
    (status === '409' && path === '/api/admin/customer-records') ||
    // media deletion previews and optimistic metadata/folder conflicts (#765)
    (status === '409' && /^\/api\/admin\/media(?:\/bulk|\/[^/]+)?$/.test(path)) ||
    // The release journey asserts a stale decision's409 and explicitly reloads before retrying (#848).
    (status === '409' && /^\/api\/admin\/media\/[^/]+\/release$/.test(path)) ||
    // The media journey injects one upload limit response, then retries against the real server.
    (status === '429' && path === '/api/admin/media') ||
    (status === '409' && /^\/api\/admin\/media-folders\/[^/]+$/.test(path)) ||
    // removing the last placement of content in a listing asks for confirmation first (422 membership_confirmation)
    (status === '422' && /^\/api\/admin\/content\/[^/]+\/placements\/[^/]+$/.test(path)) ||
    // the version conflict of two editors of the same legal text (409 version_conflict, SR-07)
    (status === '409' && /^\/api\/admin\/legal\/revisions\/[^/]+(?:\/publish)?$/.test(path))
  );
};

const closedCommentPages = new WeakMap<Page, string>();

export async function submitClosedComment(page: Page, submit: () => Promise<void>): Promise<void> {
  const url = new URL('/api/comments/submissions', page.url()).href;
  closedCommentPages.set(page, url);
  try {
    await submit();
  } finally {
    closedCommentPages.delete(page);
  }
}

export function consumeClosedCommentError(page: Page, text: string, url: string): boolean {
  return (
    closedCommentPages.get(page) === url &&
    /^Failed to load resource: the server responded with a status of 403(?: \((?:Forbidden)?\))?$/.test(
      text,
    ) &&
    closedCommentPages.delete(page)
  );
}

const newsletterLimits = new WeakMap<Page, string>();

export async function withNewsletterLimit(
  page: Page,
  endpoint: 'subscribers' | 'imports',
  submit: () => Promise<void>,
): Promise<void> {
  newsletterLimits.set(page, new URL('/api/admin/newsletter/' + endpoint, page.url()).href);
  try {
    await submit();
  } finally {
    newsletterLimits.delete(page);
  }
}

export function consumeNewsletterLimit(page: Page, text: string, url: string): boolean {
  return (
    newsletterLimits.get(page) === url &&
    text ===
      'Failed to load resource: the server responded with a status of 429 (Too Many Requests)' &&
    newsletterLimits.delete(page)
  );
}

const disabledContactPages = new WeakSet<Page>();

export async function gotoDisabledContact(page: Page): Promise<Response | null> {
  disabledContactPages.add(page);
  try {
    return await gotoHydrated(page, '/en/contact');
  } finally {
    disabledContactPages.delete(page);
  }
}

const staleChunkPages = new WeakSet<Page>();

/** Allow deliberate 404s on /chunk-*.js while a test simulates a stale build (issue 2807). */
export async function withStaleChunks(page: Page, run: () => Promise<void>): Promise<void> {
  staleChunkPages.add(page);
  try {
    await run();
  } finally {
    staleChunkPages.delete(page);
  }
}

const takenAddressPages = new WeakMap<Page, string>();

/** Watch one duplicate address refusal during submission. The journey checks the response body. */
export async function withTakenAddress(
  page: Page,
  submit: () => Promise<void>,
  customerId?: string,
): Promise<Response> {
  const path = customerId
    ? `/api/admin/customer-records/${customerId}`
    : '/api/admin/customer-records';
  const method = customerId ? 'PATCH' : 'POST';
  const url = new URL(path, page.url()).href;
  const refused = page.waitForResponse(
    response =>
      response.url() === url && response.request().method() === method && response.status() === 409,
  );
  takenAddressPages.set(page, url);
  try {
    await submit();
    return await refused;
  } finally {
    takenAddressPages.delete(page);
  }
}

function consumeTakenAddressError(page: Page, text: string, url: string): boolean {
  return (
    takenAddressPages.get(page) === url &&
    /^Failed to load resource: the server responded with a status of 409\b/.test(text) &&
    takenAddressPages.delete(page)
  );
}

/**
 * Runs in the page: rows that have only just moved are out of reach of the pointer. A list holds back a click on them
 * (`MovedRows`), because a person cannot have seen the move yet. A test clicks sooner, and its click would be lost.
 * With this rule the check that Playwright makes of every click at the moment it arrives fails, and it tries again
 * until the rows are at rest. A constructed sheet needs no exception from the content security policy.
 */
const reachRowsAtRest = (): void => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync('bx-list-rows[data-settling] * { pointer-events: none !important }');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
};

/** For a spec that watches the errors of its pages itself. Every other spec takes `test`. */
export const unwatched = base.extend<{ siteSnapshot: void }>({
  siteSnapshot: [
    async ({ browserName: _browserName }, use, info) => {
      if (ownsSite(info.project.name, basename(info.file), !!process.env['UX_EVIDENCE_DIR'])) {
        if (process.env['CI'] !== 'true' && process.env['E2E_SNAPSHOT_DB'] === undefined) {
          info.annotations.push({
            type: 'cleanup',
            description: 'No site snapshot used. Only journey cleanup runs.',
          });
          return use();
        }
        const smoke = process.env['E2E_SMOKE'] === '1' && info.config.workers === 1;
        if (
          info.project.use.baseURL !== 'http://localhost:10252' ||
          (!smoke && process.env['E2E_GROUP'] !== info.project.name)
        )
          throw new Error('Site restoration requires the serial native project.');
        const { database, DATABASE } = await import('./native.ts');
        await withSiteSnapshot(database(), use, DATABASE);
      } else await use();
    },
    { auto: true, timeout: 60_000 },
  ],
  context: async ({ context }, use) => {
    await context.addInitScript(reachRowsAtRest);
    await use(context);
  },
});

// Listen before navigation and assert after the test, including errors raised by later language changes.
export const test = unwatched.extend({
  page: async ({ page }, use) => {
    const hydrationErrors: string[] = [];
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const cspViolations: string[] = [];

    // A page on which the content security policy (R-95-33) blocks anything fails the test, in every page.
    await page.context().exposeFunction('bxCspViolation', (violation: string) => {
      cspViolations.push(violation);
    });
    await page.context().addInitScript(() => {
      document.addEventListener('securitypolicyviolation', event =>
        (window as unknown as { bxCspViolation: (violation: string) => void }).bxCspViolation(
          `${event.violatedDirective} ${event.blockedURI} ${event.sourceFile}`,
        ),
      );
    });

    const checks: Promise<void>[] = [];
    // Every page of the context is watched, so a tab opened by the test cannot hide an error (#1175).
    const watch = (watched: Page): void => {
      watched.on('console', message => {
        if (
          message.type() === 'error' &&
          !consumeClosedCommentError(watched, message.text(), message.location().url) &&
          !consumeNewsletterLimit(watched, message.text(), message.location().url) &&
          !consumeTakenAddressError(watched, message.text(), message.location().url) &&
          !expectedRefusal(
            message.text(),
            message.location().url,
            disabledContactPages.has(watched),
            staleChunkPages.has(watched),
          )
        ) {
          consoleErrors.push(message.text());
          if (/NG0\d+/.test(message.text())) hydrationErrors.push(message.text());
        }
      });
      watched.on('pageerror', error => pageErrors.push(error.message));
      // Console resource errors omit the refusal code; inspect the narrow expected refusals below.
      const removal = /^\/api\/admin\/content\/[^/]+\/placements\/[^/]+$/;
      watched.on('response', response => {
        if (
          response.status() !== 403 ||
          !/^\/api\/admin\/media-folders\/[a-f0-9-]{36}$/.test(new URL(response.url()).pathname)
        )
          return;
        checks.push(
          response.json().then(body => {
            if (
              response.request().method() !== 'DELETE' ||
              (body as { code?: string }).code !== 'password_confirmation_required'
            )
              consoleErrors.push(`Unexpected media folder refusal on ${response.url()}`);
          }),
        );
      });
      watched.on('response', response => {
        if (response.status() !== 422 || !removal.test(new URL(response.url()).pathname)) return;
        checks.push(
          response.text().then(
            body => {
              if (!body.includes('membership_confirmation')) {
                consoleErrors.push(`Unexpected 422 on ${response.url()}: ${body.slice(0, 200)}`);
              }
            },
            (error: unknown) => {
              consoleErrors.push(`Unreadable 422 on ${response.url()}: ${String(error)}`);
            },
          ),
        );
      });
    };

    watch(page);
    page.context().on('page', watch);
    // A test that opens its own context (`browser.newContext()` or `browser.newPage()`, e.g. a visitor tab next to
    // the admin) gets the same listeners; `browser.newPage()` goes through `newContext()`.
    const browser = page.context().browser();
    const openContext = browser?.newContext.bind(browser);

    if (browser && openContext) {
      browser.newContext = async (...options) => {
        const context = await openContext(...options);

        await context.addInitScript(reachRowsAtRest);
        context.on('page', watch);

        return context;
      };
    }
    await use(page);
    if (browser && openContext) browser.newContext = openContext;
    // Every expected refusal body is read before the verdict, so the narrowed tolerance really asserts.
    await Promise.all(checks);
    expect(cspViolations, 'Content security policy violations').toEqual([]);
    expect(hydrationErrors, 'Angular hydration errors').toEqual([]);
    expect(consoleErrors, 'Browser console errors').toEqual([]);
    expect(pageErrors, 'Uncaught page exceptions').toEqual([]);
  },
});

/**
 * Runs in the page: true once the Angular click handler of the skip link is attached.
 *
 * A server-rendered element keeps its `jsaction` attribute until hydration has attached its listener. A click before
 * that is recorded and replayed later, when the skip link would move focus a second time,
 * so nothing is dispatched while the attribute is there. Afterwards the click is default-prevented only by the
 * Angular handler, which also moves focus to main: focus is put back on the body, so the probe leaves
 * nothing behind (the scroll position does not move, a test guards that).
 */
const probeHydration = (): boolean => {
  const link = document.querySelector('bx-public-layout > bx-skip-link a');

  if (link === null || link.hasAttribute('jsaction')) return false;

  let prevented = false;
  const probe = (event: Event): void => {
    prevented = event.defaultPrevented;
    event.preventDefault();
  };

  document.addEventListener('click', probe, { once: true });
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  document.removeEventListener('click', probe);
  // Focus on the body also resets the starting point of the next Tab, which stays on the focused element otherwise.
  document.body.tabIndex = -1;
  document.body.focus();
  document.body.removeAttribute('tabindex');

  return prevented;
};

/**
 * Waits until Angular has hydrated the public page, so that a click or a key press reaches the
 * Angular handlers and the translations are in place. Use it instead of `networkidle` or a fixed wait. The poll ends as
 * soon as the condition holds; its 30 seconds, like those of `goto`, only bound a page that never hydrates.
 */
export const waitForHydration = async (page: Page): Promise<void> => {
  await expect
    .poll(() => page.evaluate(probeHydration), { message: 'Page is hydrated', timeout: 30_000 })
    .toBe(true);
};

/**
 * Runs in the page. A click probe would move focus out of an open menu and change its picture (issue 2103).
 * Check hydration and the measured boxes together, without moving focus or scrolling.
 */
export const pictureReady = (dialogSelector: string | null): boolean => {
  const links = document.querySelectorAll('bx-public-layout > bx-skip-link a');
  if (links.length !== 1 || links[0]?.hasAttribute('jsaction')) return false;

  const laidOut = (node: Element | null): boolean =>
    node !== null && node.clientWidth > 0 && node.clientHeight > 0;
  if (!laidOut(document.querySelector('main#main'))) return false;
  if (dialogSelector === null) return true;

  const dialog = document.querySelector(dialogSelector);
  return (
    dialog instanceof HTMLDialogElement &&
    dialog.open &&
    laidOut(dialog) &&
    laidOut(dialog.querySelector(':scope > .panel'))
  );
};

/** Keep the existing page hydration budget and the default assertion timeout for an opened dialog. */
export const waitForHydratedPicture = async (
  page: Page,
  dialogSelector: string | null = null,
): Promise<void> => {
  await expect
    .poll(() => page.evaluate(pictureReady, dialogSelector), {
      message: `Waiting for hydration and layout of ${dialogSelector ?? 'main#main'}`,
      ...(dialogSelector === null ? { timeout: 20_000 } : {}),
    })
    .toBe(true);
};

/** Opens a public page and waits for the same active handlers as after a plain link or reload. */
export const gotoHydrated = async (page: Page, path: string): Promise<Response | null> => {
  const response = await page.goto(path);

  await waitForHydration(page);

  return response;
};

/**
 * The compact appearance menu of the site footer (#249: it replaced the full-size theme toggle and switcher there); the
 * header holds one as well (`siteAppearanceMenu`); the style guide's admin shell example has its own toggle (#149).
 */
export const siteFooterAppearance = (page: Page): Locator =>
  page.getByRole('contentinfo').locator('bx-appearance-menu');

/**
 * Opens the visible appearance menu in the footer or header, following the project's shell options.
 */
export async function siteAppearanceItem(page: Page, name: string): Promise<Locator> {
  const menu = page
    .getByRole('contentinfo')
    .or(page.getByRole('banner'))
    .locator('bx-appearance-menu:visible')
    .first();
  const trigger = menu.locator('button.trigger');

  // ArrowDown opens the menu even when a previous choice is still rendering its close.
  await trigger.press('ArrowDown');

  return menu.getByRole('menuitemradio', { name, exact: true });
}

/** The language link of the site footer (plain text links, #249); the header holds the compact language menu. */
export const siteLanguageLink = (page: Page, locale: string): Locator =>
  page.getByRole('contentinfo').locator(`bx-language-switch a[hreflang="${locale}"]`);

/** The compact appearance menu of the site header. */
export const siteAppearanceMenu = (page: Page): Locator =>
  page.getByRole('banner').locator('bx-appearance-menu');

/** The compact language menu of the site header. */
export const siteLanguageMenu = (page: Page): Locator =>
  page.getByRole('banner').locator('bx-language-menu');

/** Clicks a link that opens a new tab ("target=_blank") and returns that tab once it has loaded. */
export async function clickIntoNewTab(page: Page, link: Locator): Promise<Page> {
  const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click()]);

  await tab.waitForLoadState();
  // A new tab gets the context's viewport, not the size the opener set with setViewportSize; keep the opener's width.
  const size = page.viewportSize();
  if (size) await tab.setViewportSize(size);

  return tab;
}
