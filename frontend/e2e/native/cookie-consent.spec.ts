import { type ContentSettings, type SecuritySettings } from '@basic/api';
import { expect } from '@playwright/test';

import { pageSegments } from '../../libs/core/i18n/src/legal-slugs';
import { adminText } from '../helpers/admin-text';
import { expectNoAxeViolations, AXE_TEST_TIMEOUT_MS } from '../helpers/axe';
import { gotoHydrated, test } from '../helpers/browser';
import { expectConsentPhone } from '../helpers/consent-phone';
import {
  blogAddress,
  placeBlogContent,
  removeContentPlacements,
  type OwnedContentPlacement,
} from '../helpers/managed-pages';
import {
  API,
  apiSession,
  createAdmin,
  joinApps,
  navigateIn,
  RUN,
  signIn,
  SITE_ORIGIN,
} from '../helpers/real-admin';
import { FIRST_LOCALE } from '../helpers/site-languages';

const headers = { Origin: SITE_ORIGIN, 'Content-Type': 'application/json' };
const provider = 'https://player.vimeo.com/video/123456';

// Real settings, publication and anonymous SSR; the provider response is local so this test never needs its network.
test('switches on consent, blocks provider requests, loads one video, accepts and withdraws', async ({
  page,
  browser,
}) => {
  test.setTimeout(AXE_TEST_TIMEOUT_MS);
  const account = createAdmin('cookie-consent');
  const client = await apiSession(account);
  const stored = await client.get(API + '/api/admin/settings/content');
  expect(stored.status()).toBe(200);
  const settings = (await stored.json()) as ContentSettings;
  const securityResponse = await client.get(API + '/api/admin/settings/security');
  expect(securityResponse.status()).toBe(200);
  const security = (await securityResponse.json()) as SecuritySettings;
  expect(settings.cookieNotice?.customPrivacy).toBe(security.usagePrivacy?.ownText);
  const { termsAvailable: _termsAvailable, ...legal } = settings.legal;
  const restore = {
    ...settings,
    legal,
    ...(settings.cookieNotice
      ? {
          cookieNotice: {
            enabled: settings.cookieNotice.enabled,
            texts: settings.cookieNotice.texts,
          },
        }
      : {}),
  };
  const slug = 'cookie-consent-' + RUN;
  let placement: OwnedContentPlacement | undefined;
  let contentId: string | undefined;
  const visitor = await browser.newContext({
    baseURL: SITE_ORIGIN,
    viewport: { width: 390, height: 844 },
  });
  const visitorPage = await visitor.newPage();
  const requests: string[] = [];
  visitorPage.on('request', request => {
    if (/https:\/\/(?:player\.vimeo\.com|www\.youtube-nocookie\.com)\//.test(request.url())) {
      requests.push(request.url());
    }
  });
  await visitorPage.route('https://player.vimeo.com/**', route =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>Local video response</title>',
    }),
  );

  try {
    const reset = await client.put(API + '/api/admin/settings/content', {
      headers,
      data: { ...restore, cookieNotice: { enabled: false, texts: {} } },
    });
    expect(reset.status()).toBe(200);
    const created = await client.post(API + '/api/admin/blog/posts', {
      headers,
      data: {
        kind: 'page',
        status: 'draft',
        publishedAt: null,
        teaserMediaId: null,
        blocks: [
          {
            type: 'embed',
            shared: { url: provider },
            translations: { [FIRST_LOCALE]: { title: 'Consent video', caption: '' } },
          },
        ],
        translations: [
          {
            locale: FIRST_LOCALE,
            title: 'Consent video ' + RUN,
            slug,
            excerpt: '',
            bodyMarkdown: '',
            seoTitle: null,
            metaDescription: null,
            noindex: true,
            nofollow: false,
          },
        ],
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    contentId = ((await created.json()) as { id: string }).id;
    placement = await placeBlogContent(
      { request: client },
      contentId,
      slug,
      'Consent video ' + RUN,
      API,
    );
    const published = await client.post(API + `/api/admin/blog/posts/${contentId}/publish`, {
      headers,
      data: {},
    });
    expect(published.status(), await published.text()).toBe(200);

    await joinApps(page);
    await signIn(page, account);
    await navigateIn(page, adminText('admin.nav.settings'), adminText('admin.settings.area.legal'));
    await page
      .locator('bx-switch label')
      .filter({ hasText: adminText('admin.settings.content.cookieNotice.enabled') })
      .click();
    await expect(
      page.getByRole('switch', {
        name: adminText('admin.settings.content.cookieNotice.enabled'),
        exact: true,
      }),
    ).toBeChecked();
    const saved = page.waitForResponse(
      response =>
        response.request().method() === 'PATCH' &&
        response.url().endsWith('/api/admin/settings/legal'),
    );
    await page
      .locator('[data-section="settings-cookie-notice"]')
      .getByRole('button', { name: adminText('admin.blog.save'), exact: true })
      .click();
    expect((await saved).status()).toBe(200);
    await expect(
      page
        .locator('[data-section="settings-cookie-notice"]')
        .getByText(adminText('sectionFooter.unchanged'), { exact: true }),
    ).toBeVisible();

    const listing = await blogAddress({ request: client }, FIRST_LOCALE, API);
    const path = `${listing}/${slug}`;
    const html = await visitor.request.get(path);
    expect(html.status()).toBe(200);
    expect(
      html.headers()['content-security-policy'],
      'Start native SSR with CSP_FRAME_SRC=https://player.vimeo.com',
    ).toContain('https://player.vimeo.com');
    expect(await html.text()).toContain(adminText('consent.title'));
    const site = await client.get(API + '/api/site');
    expect(site.status()).toBe(200);
    const publicSite = (await site.json()) as { cookieNotice: { version: string } };
    expect(publicSite.cookieNotice.version).toMatch(/^v-[a-p]{64}$/);
    expect(await html.text()).not.toMatch(/<iframe[^>]+src="https:\/\/player\.vimeo\.com/);
    const noScript = await browser.newContext({
      baseURL: SITE_ORIGIN,
      javaScriptEnabled: false,
      viewport: { width: 320, height: 844 },
    });
    try {
      const noScriptPage = await noScript.newPage();
      await noScriptPage.goto(path);
      const staticNotice = noScriptPage.getByRole('region', {
        name: adminText('consent.title'),
        exact: true,
      });
      await expect(staticNotice).toBeVisible();
      await expect(staticNotice.getByRole('button')).toHaveCount(0);
      await expect(staticNotice.getByRole('link')).toHaveAttribute(
        'href',
        `/${FIRST_LOCALE}/${pageSegments('privacy', FIRST_LOCALE).join('/')}`,
      );
      const staticFrame = noScriptPage.locator('bx-cookie-notice-host bx-page-frame');
      await expect(staticFrame).toHaveCSS('position', 'fixed');
      await noScriptPage.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const footerBox = await noScriptPage.getByRole('contentinfo').boundingBox();
      const noticeBox = await staticFrame.boundingBox();
      if (!footerBox || !noticeBox) throw new Error('Footer or static notice has no layout box.');
      expect(footerBox.y + footerBox.height).toBeLessThanOrEqual(noticeBox.y);
      expect(noticeBox.y + noticeBox.height).toBe(
        await noScriptPage.evaluate(() => window.innerHeight),
      );
    } finally {
      await noScript.close();
    }
    await gotoHydrated(visitorPage, path);
    expect(await visitorPage.evaluate(() => window.scrollY)).toBe(0);
    const notice = visitorPage.getByRole('region', {
      name: adminText('consent.title'),
      exact: true,
    });
    await expect(notice).toBeVisible();
    expect(requests).toEqual([]);
    await expectNoAxeViolations(visitorPage, 'Cookie notice and blocked video');
    await notice
      .getByRole('button', { name: adminText('consent.necessaryOnly'), exact: true })
      .click();
    await expect(notice).toHaveCount(0);
    await expect(visitorPage.locator('#main')).toBeFocused();
    expect(await visitorPage.evaluate(() => window.scrollY)).toBe(0);
    await expect(visitorPage.locator('bx-embed-block iframe')).toHaveCount(0);
    expect(requests).toEqual([]);
    await visitorPage.getByRole('button', { name: adminText('consent.load'), exact: true }).click();
    await expect.poll(() => requests).toEqual([provider]);
    await visitorPage
      .getByRole('button', { name: adminText('consent.settings'), exact: true })
      .click();
    await expect(
      notice.getByRole('switch', { name: adminText('consent.external'), exact: true }),
    ).not.toBeChecked();
    await notice
      .getByRole('button', { name: adminText('consent.necessaryOnly'), exact: true })
      .click();
    await expect(
      visitorPage.getByRole('button', { name: adminText('consent.settings'), exact: true }),
    ).toBeFocused();
    await expect(visitorPage.locator('bx-embed-block iframe')).toHaveCount(0);
    expect(requests).toEqual([provider]);
    await visitorPage
      .getByRole('button', { name: adminText('consent.settings'), exact: true })
      .click();
    await notice.getByRole('button', { name: adminText('consent.acceptAll'), exact: true }).click();
    await visitorPage.locator('bx-embed-block').scrollIntoViewIfNeeded();
    await expect.poll(() => requests).toEqual([provider, provider]);
    await visitorPage
      .getByRole('button', { name: adminText('consent.settings'), exact: true })
      .click();
    await expect(
      notice.getByRole('switch', { name: adminText('consent.external'), exact: true }),
    ).toBeChecked();
    await notice
      .getByRole('button', { name: adminText('consent.necessaryOnly'), exact: true })
      .click();
    await expect(visitorPage.locator('bx-embed-block iframe')).toHaveCount(0);
    expect((await visitor.cookies()).filter(cookie => cookie.name === 'bx_consent')).toHaveLength(
      1,
    );
    await expectConsentPhone(visitorPage, path);
    // The style guide is for signed-in staff (an anonymous visit is a 404): the signed-in admin session opens it.
    await gotoHydrated(page, SITE_ORIGIN + `/${FIRST_LOCALE}/styleguide/components/overlays`);
    await expect(page.locator('bx-cookie-notice-host bx-cookie-notice')).toHaveCount(0);
  } finally {
    try {
      const restored = await client.put(API + '/api/admin/settings/content', {
        headers,
        data: restore,
      });
      expect(restored.status(), await restored.text()).toBe(200);
    } finally {
      try {
        if (placement)
          await removeContentPlacements({ request: client }, placement, undefined, API);
      } finally {
        try {
          if (contentId) {
            const url = API + `/api/admin/blog/posts/${contentId}`;
            const current = await client.get(url);
            expect(current.status(), await current.text()).toBe(200);
            const content = (await current.json()) as { version: number; trashed: boolean };
            if (!content.trashed) {
              const trashed = await client.post(url + '/trash', {
                headers,
                data: { version: content.version },
              });
              expect(trashed.status(), await trashed.text()).toBe(200);
            }
            const removed = await client.delete(url, { headers });
            expect(removed.status(), await removed.text()).toBe(204);
          }
        } finally {
          await visitor.close();
          await client.dispose();
        }
      }
    }
  }
});
