import { expect, type Page } from '@playwright/test';

import { formatDuration } from '../../libs/core/i18n/src/formatting';
import { gotoHydrated } from '../helpers/browser';
import { crossDialogBoundary } from '../helpers/dialog-focus';
import { ENABLED_LOCALES, FIRST_LOCALE } from '../helpers/site-languages';
import { drainGuideRoutes, test } from '../helpers/styleguide';
import { catalogueText, styleguideText } from '../helpers/styleguide-text';

test.afterEach(drainGuideRoutes);

for (const width of [390, 1024, 1440]) {
  test(`closing sections keep default padding and let project components own it at ${width}px`, {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await gotoHydrated(page, '/en/styleguide/components/data');
    const defaultBand = page.locator('bx-styleguide-closing-band .closing');
    const projectBand = page.locator('[data-testid="closing-component-example"] .closing');
    const project = projectBand.locator('bx-styleguide-project-closing');

    for (const edge of ['padding-top', 'padding-bottom']) {
      const defaultPadding = await defaultBand.evaluate(
        (element, property) => getComputedStyle(element).getPropertyValue(property),
        edge,
      );
      expect(parseFloat(defaultPadding)).toBeGreaterThan(0);
      await expect(projectBand).toHaveCSS(edge, '0px');
      await expect(project).toHaveCSS(edge, defaultPadding);
    }
    const gutter = await defaultBand.evaluate(element => getComputedStyle(element).paddingLeft);

    await expect(projectBand).toHaveCSS('padding-left', gutter);
    await expect(projectBand).toHaveCSS('padding-right', gutter);
    await expect(projectBand).toHaveAccessibleName("Let's talk");
  });
}

// The wide example stands in a column narrower than the wide bar of a website (issue 2683): the navigation is beside the
// tools or behind the menu button, never under them, and no hidden entry makes its row wider.
for (const locale of ['de', 'fr'] as const) {
  test(`a long button stays inside the header with centred navigation (${locale})`, {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoHydrated(page, `/${locale}/styleguide/templates`);
    const header = page.locator('#site-header-compact-phone bx-public-header[data-bar="desktop"]');
    const button = header.locator('.tools .cta');

    // The compact example has the real button. Exercise the centre grid with tools wider than one column.
    await header.evaluate(element => {
      element.setAttribute('data-nav', 'center');
      element.parentElement?.style.setProperty('width', '800px');
    });
    await button.evaluate(
      (element, label) => {
        element.textContent = label;
      },
      locale === 'de' ? 'Kostenloses Beratungsgespräch' : 'Demander un rendez-vous gratuit',
    );

    await expect(button).toBeVisible();
    await expect(header.locator('.bar')).toHaveCSS('display', 'grid');
    await expect(header.locator('bx-navigation.nav')).toBeVisible();
    await expect
      .poll(() =>
        header.evaluate(element => {
          const bar = element.querySelector('.bar')?.getBoundingClientRect();
          const tools = element.querySelector('.tools')?.getBoundingClientRect();
          const nav = element.querySelector('bx-navigation.nav')?.getBoundingClientRect();
          const cta = element.querySelector('.tools .cta')?.getBoundingClientRect();

          return Boolean(
            bar &&
              tools &&
              nav &&
              cta &&
              tools.width > bar.width / 3 &&
              nav.right <= tools.left + 1 &&
              cta.right <= bar.right + 1 &&
              tools.right <= bar.right + 1,
          );
        }),
      )
      .toBe(true);
  });

  test(`a header button leaves the navigation its room, or the menu button (${locale})`, {
    tag: '@starter-demo',
  }, async ({ page }) => {
    for (const width of [768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await gotoHydrated(page, `/${locale}/styleguide/templates`);
      const bar = page.locator('#site-header-compact-phone bx-public-header[data-bar="desktop"]');

      await bar.scrollIntoViewIfNeeded();
      await expect(bar.locator('.tools .cta')).toBeVisible();
      await expect
        .poll(() =>
          bar.evaluate(header => {
            const nav = header.querySelector('bx-navigation.nav nav');
            const shown = nav?.getClientRects().length === 1;
            const menu = header.querySelector('.menu-button')?.getClientRects().length === 1;
            const entries = [...(nav?.querySelectorAll('.items > li:not(.overflowed)') ?? [])];
            const tools = header.querySelector('.tools')?.getBoundingClientRect().left ?? 0;

            return {
              ways: [shown, menu].filter(Boolean).length,
              under: shown
                ? entries.filter(entry => entry.getBoundingClientRect().right > tools + 1).length
                : 0,
              wider: shown && nav.scrollWidth > nav.clientWidth + 1,
            };
          }),
        )
        .toEqual({ ways: 1, under: 0, wider: false });
    }

    // less room than the shortest form of the navigation: the menu button comes, the tools stay; with the room back, back again
    const bar = page.locator('#site-header-compact-phone bx-public-header[data-bar="desktop"]');
    const frame = (width: string): Promise<void> =>
      bar.evaluate((header, value) => {
        header.parentElement?.style.setProperty('min-width', value);
        header.parentElement?.style.setProperty('width', value);
      }, width);

    await frame('30rem');
    await expect(bar.locator('.menu-button')).toBeVisible();
    await expect(bar.locator('bx-navigation.nav')).toBeHidden();
    await expect(bar.locator('.tools .cta')).toBeVisible();
    await expect(bar.locator('.tools bx-language-menu')).toBeVisible();
    await frame('40rem');
    await expect(bar.locator('.menu-button')).toBeHidden();
    await expect(bar.locator('bx-navigation.nav')).toBeVisible();
  });
}

test('a pressed button differs from the others in high contrast', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/forms`);
  const colors = (pressed: boolean): Promise<string[]> =>
    page
      .locator(`bx-styleguide-form-examples bx-button-group button[aria-pressed="${pressed}"]`)
      .first()
      .evaluate(element => {
        const { backgroundColor, color } = getComputedStyle(element);
        return [backgroundColor, color];
      });
  const [on, off] = [await colors(true), await colors(false)];

  expect(on[0], 'the background').not.toBe(off[0]);
  expect(on[1], 'the text on the background').not.toBe(on[0]);
});

test('optional listing controls keep their targets and announce the active choice', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await gotoHydrated(page, '/en/styleguide/components/navigation');
  const view = page.locator('bx-view-switch[data-variant="separate"]');
  await view.getByRole('button', { name: 'List view' }).click();
  await expect(view.getByRole('button', { name: 'List view' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const pagination = page.locator('bx-pagination[data-variant="pill"]');
  await expect(pagination.getByRole('link', { name: 'Back', exact: true })).toHaveAttribute(
    'href',
    /page=2/,
  );
  await expect(pagination.locator('[aria-current="page"]')).toHaveText('3');
  await page.goto('/en/styleguide/components/data');
  await expect(page.locator('bx-chip[data-size="lg"] .current')).toBeVisible();
  await expect(page.locator('bx-chip[data-variant="tag"] .label')).toHaveText('Topics');
  await expect(page.locator('#display bx-post-card')).toHaveCount(0);
  await expect(page.locator('#display .tiles').first()).toHaveCSS('align-items', 'flex-start');
  const posts = page.locator('#display-post-cards');
  await expect(
    posts.getByRole('heading', { name: 'Public post cards', exact: true }),
  ).toBeVisible();
  await expect(posts.locator('.when')).toContainText(
    'Use a public post card to link to an article',
  );
  await expect(posts.locator('bx-post-card h2')).toHaveText([
    'Outlined post card',
    'Filled post card',
  ]);
  await expect(posts.locator('bx-post-card[data-date-style="mono-accent"] time')).toHaveAttribute(
    'datetime',
    '2026-12-02T12:00:00Z',
  );
  await expect(page.locator('[data-testid="compact-head-compact"] .eyebrow')).toHaveText(
    'Services',
  );
  const headDate = page.locator('[data-testid="compact-head-compact"] time');
  await expect(headDate).toHaveCSS('font-family', /mono/i);
  const legal = page.locator('[data-testid="legal-frame-options"] .legal');
  await expect(legal).toHaveClass(/content-edge/);
  await expect(legal).toHaveClass(/small-body/);
});

test.describe('without scripting', { tag: '@starter-demo' }, () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 390, height: 900 } });
  test('tabs remain readable under their labels and script-only actions are hidden', async ({
    page,
  }) => {
    await page.goto('/en/styleguide/components/navigation');
    for (const selector of ['#navigation-tabs bx-tabs', '[data-testid="tabs-pill"] bx-tabs']) {
      const tabs = page.locator(selector).first();
      await expect(tabs.getByRole('tablist')).toHaveCount(0);
      await expect(tabs.locator('.list')).toBeHidden();
      for (const [label, body] of [
        ['Overview', 'We deliver within two to three working days.'],
        ['Details', 'Parcels up to 30 kg are delivered to your door.'],
        ['Reviews', 'Customers rate the delivery 4.8 out of 5.'],
      ] as const) {
        const panel = tabs
          .locator('bx-tab')
          .filter({ has: page.getByRole('heading', { name: new RegExp(label) }) });
        await expect(panel).toBeVisible();
        await expect(panel).toContainText(body);
      }
    }
    await page.goto('/en/styleguide/components/actions');
    await expect(page.getByRole('button', { name: 'Press me', exact: true })).toHaveCount(0);
    await expect(page.locator('[data-testid="presses"]')).toBeVisible();
  });
});

for (const width of [390, 1440]) {
  test(`pill tabs keep one scrolling row and activate the focused panel at ${width}px`, {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const locale = width === 390 ? 'de' : 'en';
    await gotoHydrated(page, `/${locale}/styleguide/components/navigation`);
    const tabs = page.locator('[data-testid="tabs-pill"] bx-tabs');
    const first = tabs.getByRole('tab', {
      name: locale === 'de' ? 'Übersicht 0' : 'Overview 0',
      exact: true,
    });
    const last = tabs.getByRole('tab', {
      name: locale === 'de' ? 'Bewertungen 3' : 'Reviews 3',
      exact: true,
    });
    const list = tabs.locator('.list');
    if (width === 390) {
      await expect(list).toHaveClass(/overflow-end/);
      await expect(list).not.toHaveCSS('mask-image', 'none');
    }
    await first.focus();
    await page.keyboard.press('End');
    await expect(last).toBeFocused();
    await expect(last).toHaveAttribute('aria-selected', 'true');
    expect(
      await last.evaluate(button => {
        const edge = button.parentElement?.getBoundingClientRect();
        const tab = button.getBoundingClientRect();
        return edge !== undefined && tab.left >= edge.left - 1 && tab.right <= edge.right + 1;
      }),
    ).toBe(true);
    await expect(list).not.toHaveClass(/overflow-end/);
    if (width === 390) await expect(list).toHaveClass(/overflow-start/);
    await expect(tabs.getByRole('tabpanel')).toHaveCount(1);
    await expect(tabs.getByRole('tabpanel')).toContainText(
      locale === 'de'
        ? 'Kunden bewerten die Lieferung mit 4,8 von 5.'
        : 'Customers rate the delivery 4.8 out of 5.',
    );
    const rows = await tabs
      .getByRole('tab')
      .evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().top));
    expect(new Set(rows).size).toBe(1);
    await expect(list).toHaveCSS('overflow-x', 'auto');
    await page.keyboard.press('Home');
    await expect(first).toBeFocused();
    await expect(list).not.toHaveClass(/overflow-start/);
  });

  test(`the invented header account exposes one control and can sign out at ${width}px`, {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await gotoHydrated(page, '/en/styleguide/templates');
    const account = page.locator('[data-testid="header-signed-in-account"]');
    const control = account.getByRole('button', {
      name: 'Account menu, signed in as Ada Lovelace',
    });
    await expect(control).toHaveCount(1);
    await expect(account.locator('bx-avatar:visible')).toHaveCount(1);
    await expect(account.locator('.mobile.trigger')).toHaveCSS(
      'display',
      width === 390 ? 'inline-flex' : 'none',
    );
    await expect(account.locator('.desktop')).toHaveCSS(
      'display',
      width === 390 ? 'none' : 'contents',
    );
    await control.click();
    for (const [label, href] of [
      ['My account', '/en/account/profile'],
      ['Security', '/en/account/security'],
      ['Privacy', '/en/account/privacy'],
    ] as const) {
      await expect(
        account.getByRole(width === 390 ? 'link' : 'menuitem', { name: label, exact: true }),
      ).toHaveAttribute('href', href);
    }
    await account
      .getByRole(width === 390 ? 'button' : 'menuitem', { name: 'Sign out', exact: true })
      .click();
    await expect(account.getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute(
      'href',
      '/en/account/sign-in',
    );
  });
}

test('image carousel: thumbnail keys, viewer and back, and native swipe wrapping share the same position', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoHydrated(page, '/en/styleguide/components/media');
  const carousel = page.locator('[data-fixture="five"] bx-image-carousel');
  const tabs = carousel.getByRole('tab');
  const opener = carousel.getByRole('button', { name: 'Open image viewer' });
  const position = carousel.locator('.position');
  await expect(position).toHaveText('Image 1 of 5');
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
  await expect
    .poll(() =>
      carousel.locator('.track').evaluate(node => Math.round(node.scrollLeft / node.clientWidth)),
    )
    .toBe(1);
  const failed = page.locator('[data-fixture="failed"]');
  await failed.scrollIntoViewIfNeeded();
  await expect(failed.locator('[role="tabpanel"]:not([aria-hidden]) .message')).toHaveText(
    'This image could not load.',
  );
  await expect(failed.getByRole('tab').first().locator('img')).toHaveCount(0);
  await expect(failed.getByRole('tab').first().locator('bx-icon svg')).toBeVisible();
  await tabs.first().focus();
  await page.keyboard.press('End');
  await expect(tabs.last()).toBeFocused();
  await expect(position).toHaveText('Image 5 of 5');
  await page.keyboard.press('ArrowRight');
  await expect(tabs.first()).toBeFocused();
  await expect(position).toHaveText('Image 1 of 5');
  await page.keyboard.press('Shift+Tab');
  await expect(opener).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const dialog = carousel.locator('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('h2')).toHaveText('Image 2 of 5');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(opener).toBeFocused();
  await expect(position).toHaveText('Image 3 of 5');

  // CDP sends native touch input, rather than simulating a scroll event or installing touch handlers.
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const swipe = async (direction: number): Promise<void> => {
    const track = carousel.locator('.track');
    await track.scrollIntoViewIfNeeded();
    const box = await track.boundingBox();
    if (!box) throw new Error('Carousel track is missing');
    const x = box.x + box.width * (direction > 0 ? 0.8 : 0.2);
    const y = box.y + box.height / 2;
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let step = 1; step <= 6; step += 1) {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: x - (direction * box.width * 0.6 * step) / 6, y }],
      });
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await opener.focus();
  await page.keyboard.press('End');
  await swipe(1);
  await expect(position).toHaveText('Image 1 of 5');
  await expect
    .poll(() =>
      carousel.locator('.track').evaluate(node => Math.round(node.scrollLeft / node.clientWidth)),
    )
    .toBe(1);
  await swipe(-1);
  await expect(position).toHaveText('Image 5 of 5');
  await session.detach();

  const forty = page.locator('[data-fixture="forty"] bx-image-carousel');
  await forty.getByRole('tab').first().focus();
  await page.keyboard.press('End');
  await expect(forty.getByRole('tab').last()).toBeFocused();
  expect(await forty.locator('.track').evaluate(node => node.getAnimations().length)).toBe(0);
  expect(
    await forty.locator('.strip').evaluate(node => {
      const selected = node.querySelector('[aria-selected="true"]');
      if (!selected) return false;
      const strip = node.getBoundingClientRect();
      const tab = selected.getBoundingClientRect();
      return tab.left >= strip.left && tab.right <= strip.right + 1;
    }),
  ).toBe(true);
});

const TABLE = '#display-table bx-table:has(input[type="search"])';

// The dialog and the drawer of the style guide by keyboard (the Jest polyfill of <dialog> implements neither the focus
// trap nor Escape nor focus restoration, so only a browser can prove them): focus goes in, Tab stays inside, Escape and
// the close button close, and focus returns to the opener.
for (const [name, section, trigger] of [
  ['dialog', '[data-testid="standard-dialog"]', 'open-dialog'],
  ['drawer', '#overlays-drawer', 'open-drawer'],
] as const) {
  test(`${name}: focus goes in, Tab stays inside, Escape closes and focus returns to the opener`, async ({
    page,
  }) => {
    await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/components/overlays`);

    const opener = page.locator(`[data-testid="${trigger}"] button`);
    const dialog = page.locator(`${section} dialog`);

    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveJSProperty('open', true);
    await expect(dialog.locator(':focus')).toHaveCount(1);

    // After the last control a browser moves focus to its own interface (the body) and then back to the first control;
    // the page behind is never reached.
    const places: string[] = [];

    for (let press = 0; press < 12; press += 1) {
      await page.keyboard.press(press < 8 ? 'Tab' : 'Shift+Tab');
      places.push(
        await dialog.evaluate(element =>
          element.contains(document.activeElement)
            ? 'dialog'
            : document.activeElement === document.body
              ? 'browser'
              : 'page',
        ),
      );
    }

    expect(places).not.toContain('page');
    expect(places).toContain('dialog');

    const controls = dialog.locator('button:not([disabled]), input:not([disabled]), a[href]');
    await controls.first().focus();
    await crossDialogBoundary(page, dialog, 'Shift+Tab');
    await expect(controls.last()).toBeFocused();
    await crossDialogBoundary(page, dialog, 'Tab');
    await expect(controls.first()).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveJSProperty('open', false);
    await expect(opener).toBeFocused();

    // the close button does the same
    await opener.click();
    await expect(dialog).toHaveJSProperty('open', true);
    await dialog.locator('header button').click();
    await expect(dialog).toHaveJSProperty('open', false);
    await expect(opener).toBeFocused();
  });
}

// The shared confirmation layout must keep actions visible without pinning a tall title above the body.
for (const locale of ENABLED_LOCALES) {
  for (const scheme of ['light', 'dark']) {
    for (const width of locale === 'de' ? [320, 390] : [390]) {
      test(`dialog reflow: ${locale} ${scheme} actions stay visible at ${width} px and 200% text`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 844 });
        await page
          .context()
          .addCookies([{ name: 'bx_scheme', value: scheme, url: 'http://localhost' }]);
        await page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('html{font-size:200% !important}');
          document.adoptedStyleSheets = [sheet];
        });
        await gotoHydrated(page, `/${locale}/styleguide/components/overlays`);
        await page.evaluate(() => document.fonts.ready);
        const opener = page.locator('[data-testid="open-dialog-long"] button');
        await opener.click();
        const dialog = page.locator('[data-testid="long-dialog"] dialog');
        const scroll = dialog.locator('.scroll-region');
        const controls = dialog.locator('button');
        await expect(controls.first()).toBeFocused();
        await expect(scroll).toHaveJSProperty('scrollTop', 0);
        const measure = await dialog.evaluate(node => {
          const frame = node.getBoundingClientRect();
          const footer = node.querySelector('footer');
          const region = node.querySelector('.scroll-region');
          if (!footer || !region) throw new Error('Dialog regions missing');
          return {
            inside: [...footer.querySelectorAll('button')].every(button => {
              const box = button.getBoundingClientRect();
              return (
                box.top >= frame.top &&
                box.bottom <= frame.bottom &&
                box.left >= frame.left &&
                box.right <= frame.right
              );
            }),
            sideways:
              node.scrollWidth > node.clientWidth || region.scrollWidth > region.clientWidth,
            scrolls: region.scrollHeight > region.clientHeight,
            sameRegion:
              region.contains(node.querySelector('header')) &&
              region.contains(node.querySelector('.body')),
            fullTitleWidth:
              Math.abs(
                (node.querySelector('h2')?.getBoundingClientRect().width ?? 0) -
                  (node.querySelector('header')?.getBoundingClientRect().width ?? 0),
              ) <= 1,
          };
        });
        expect(measure).toEqual({
          inside: true,
          sideways: false,
          scrolls: true,
          sameRegion: true,
          fullTitleWidth: true,
        });
        const footerBefore = await dialog.locator('footer').boundingBox();
        await expect(dialog.locator('footer')).toHaveClass('content-below');
        await scroll.evaluate(node => {
          node.scrollTop = node.scrollHeight;
        });
        expect(await scroll.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
        await expect(dialog.locator('footer')).not.toHaveClass('content-below');
        expect(await dialog.locator('footer').boundingBox()).toEqual(footerBefore);
        await page.keyboard.press('Tab');
        await expect(controls.nth(1)).toBeFocused();
        const focus = await controls.nth(1).evaluate(element => {
          const style = getComputedStyle(element);
          const box = element.getBoundingClientRect();
          const panel = element.closest('dialog')?.getBoundingClientRect();
          const ring =
            Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset);
          if (!panel) throw new Error('The dialog is missing');
          return {
            style: style.outlineStyle,
            width: Number.parseFloat(style.outlineWidth),
            inside: box.left - ring >= panel.left && box.right + ring <= panel.right,
          };
        });
        expect(focus.style).not.toBe('none');
        expect(focus.width).toBeGreaterThan(0);
        expect(focus.inside, 'the focused action ring is not clipped').toBe(true);
        await page.keyboard.press('Tab');
        await expect(controls.nth(2)).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveJSProperty('open', false);
        await expect(opener).toBeFocused();
      });
    }
  }
}

// Browser focus, paint timing and our integration behaviour; component logic stays in Jest.
// The counter of the loading-button example in the language of the run: `Pressed: 0` in English.
const pressed = (count: number): string =>
  styleguideText(FIRST_LOCALE, 'actions.try.count', { count });

const outlineOf = (page: Page, selector: string): Promise<{ style: string; width: string }> =>
  page.evaluate(sel => {
    const element = document.querySelector(sel);
    const css = element ? getComputedStyle(element) : null;

    return { style: css?.outlineStyle ?? 'missing', width: css?.outlineWidth ?? '0px' };
  }, selector);

test('the same button ignores Enter, Space and a click while it is loading and works again afterwards', async ({
  page,
}) => {
  await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/components/actions`);
  const counter = page.locator('[data-testid="presses"]');
  const button = counter.locator('xpath=preceding-sibling::bx-button//button');
  const busy = page.locator('#actions input[role="switch"]');

  await busy.focus();
  await page.keyboard.press('Space');
  await expect(busy).toBeChecked();
  await expect(button).toHaveAttribute('aria-busy', 'true');

  await button.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await button.click();
  await expect(counter).toHaveText(pressed(0));

  await busy.focus();
  await page.keyboard.press('Space');
  await expect(button).not.toHaveAttribute('aria-busy', 'true');
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(counter).toHaveText(pressed(1));
});

test('every kind of control shows a focus ring when it is reached by keyboard', async ({
  page,
}) => {
  // the page of each control: the buttons and links are actions, the fields have the Forms page
  const targets: [string, string][] = [
    ['#actions tbody tr:first-child td:nth-child(2) button', '/components/actions'],
    ['#actions-links bx-link a', '/components/actions'],
    ['#forms input[type="email"]', '/forms'],
    ['#forms textarea', '/forms'],
    ['#forms select', '/forms'],
    ['#forms-choices input[type="checkbox"]:not([role])', '/forms'],
    ['#forms-choices input[role="switch"]', '/forms'],
  ];
  let opened = '';

  for (const [target, path] of targets) {
    if (path !== opened) {
      await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide${path}`);
      opened = path;
    }

    await page.locator(target).first().focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(page.locator(target).first()).toBeFocused();

    const outline = target.includes('role="switch"')
      ? await outlineOf(page, '#forms-choices input[role="switch"] ~ .track')
      : await outlineOf(page, `${target}`);

    expect({ target, style: outline.style }).toEqual({ target, style: 'solid' });
    expect({ target, wide: Number.parseFloat(outline.width) >= 2 }).toEqual({
      target,
      wide: true,
    });
  }
});

test('pagination: a click selects the page and the address carries it', async ({ page }) => {
  await gotoHydrated(
    page,
    `/${FIRST_LOCALE}/styleguide/components/navigation#navigation-pagination`,
  );
  const example = page.locator('[data-testid="states-pagination"] bx-pagination').nth(1);

  await example
    .locator(
      `a[aria-label="${catalogueText(FIRST_LOCALE, 'core', 'pagination.page', { number: 7 })}"]`,
    )
    .click();
  await expect(example.locator('[aria-current="page"]')).toHaveText('7');
  await expect(page).toHaveURL(/\?page=7#navigation-pagination$/);
});

test('toast: the live region is there before a message, a message goes into it and focus stays', async ({
  page,
}) => {
  await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/components/feedback`);
  const region = page.locator('bx-toast-region [role="status"]');

  await expect(region).toHaveAttribute('aria-live', 'polite');
  await expect(region.locator('bx-toast')).toHaveCount(0);

  const button = page.locator('[data-testid="toast-buttons"] button').nth(1);

  await button.focus();
  await page.keyboard.press('Enter');
  await expect(region.locator('bx-toast')).toHaveCount(1);
  await expect(region).toContainText(
    styleguideText(FIRST_LOCALE, 'overlays.toast.messages.success'),
  );
  await expect(button).toBeFocused();
  await region.locator('button.dismiss').click();
  await expect(region.locator('bx-toast')).toHaveCount(0);

  // Fake time instead of a real wait: the reading time passes when the test says so, on any machine.
  await page.clock.install();
  await page.locator('[data-testid="toast-buttons"] button').first().click();
  await expect(region.locator('bx-toast')).toHaveCount(1);
  // outside its button a toast lets the pointer through to the page (issue 455), so the button is where it waits
  await region.locator('bx-toast button.dismiss').hover();
  await page.clock.runFor(8000);
  await expect(region.locator('bx-toast')).toHaveCount(1);
  await page.mouse.move(0, 0);
  await page.clock.runFor(12000);
  await expect(region.locator('bx-toast')).toHaveCount(0);
});

// The save snackbar is centred at the bottom of the page at every width (#969).
for (const width of [390, 1440]) {
  test(`snackbar: the save confirmation is centred at the bottom at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/components/feedback`);
    await page.locator('[data-testid="show-snackbar"] button').click();

    const snackbar = page.locator('.bx-save-snackbar');

    await expect(snackbar).toContainText(styleguideText(FIRST_LOCALE, 'overlays.snackbar.message'));
    await expect(snackbar).toHaveCSS('opacity', '1');

    const box = await snackbar.boundingBox();

    expect(box).not.toBeNull();
    expect(Math.abs((box?.x ?? 0) + (box?.width ?? 0) / 2 - width / 2)).toBeLessThanOrEqual(2);
    // the one constant offset of every page (96 px), also on a page without an action bar, before and after scrolling
    const gap = async (): Promise<number> => {
      const now = await snackbar.boundingBox();

      return now === null ? -1 : Math.round(800 - (now.y + now.height));
    };

    await expect.poll(gap).toBe(96);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect.poll(gap).toBe(96);
  });
}

test('typing in the filter keeps the matching rows and announces how many are left', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await gotoHydrated(page, '/en/styleguide/components/data');

  await page.locator(`${TABLE} input[type="search"]`).fill('dort');
  await expect(page.locator(`${TABLE} tbody tr`)).toHaveCount(1);
  await expect(page.locator(`${TABLE} tbody th`)).toHaveText('Dortmund');
  await expect(page.locator(`${TABLE} [role="status"]`)).toHaveText('1 of 12 rows shown');
  await expect(page.locator(`${TABLE} nav`)).toHaveCount(0);
});

test('alerts and live regions: roles, dynamic messages and polite announcement timing', async ({
  page,
}) => {
  await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/components/feedback`);
  const locale = FIRST_LOCALE;
  const guide = (key: string): string => styleguideText(locale, key);
  // `Please try again in 2 minutes, 30 seconds.` in English: the sentence of the core catalogue around the duration the
  // component formats itself (`formatDuration`), so no unit or list word is typed here.
  const waitText = (seconds: number): string =>
    catalogueText(locale, 'core', 'rateLimit.text', { wait: formatDuration(seconds, locale) });
  const alerts = page.locator('#feedback [data-testid="alerts"] bx-alert');

  await expect(alerts).toHaveCount(4);
  const roles = await alerts.evaluateAll(items =>
    items.map(item => item.querySelector('[role]')?.getAttribute('role')),
  );

  expect(roles).toEqual(['status', 'status', 'alert', 'alert']);
  await expect(alerts.nth(2)).toContainText(guide('feedback.alerts.tone.warning'));
  await expect(alerts.nth(3)).toContainText(guide('feedback.alerts.tone.error'));

  const notices = page.locator('#feedback-states bx-origin-refusal-notice');
  await expect(notices.locator('[role="alert"]')).toHaveCount(2);
  await expect(notices.first().locator('a')).toHaveAttribute('href', 'https://example.test');
  await expect(notices.last().locator('a')).toHaveCount(0);
  await expect(notices.last()).toContainText(
    catalogueText(locale, 'core', 'originRefusal.textNoAddress'),
  );
  await expect(page.locator('#feedback-states bx-error-state [role="alert"]')).toHaveCount(2);
  await expect(page.locator('#feedback-states bx-rate-limit-notice [role="status"]')).toHaveCount(
    2,
  );
  await expect(page.locator('#feedback-states bx-rate-limit-notice [role="alert"]')).toHaveCount(0);
  await expect(page.locator('#feedback-states bx-rate-limit-notice').first()).toContainText(
    waitText(150),
  );
  await expect(page.locator('[data-testid="problem-json"]')).toContainText('"status": 503');
  const added = page.locator('[data-testid="added"]');

  await page.locator(`#feedback button:has-text("${guide('feedback.alerts.try.error')}")`).click();
  await page
    .locator(`#feedback button:has-text("${guide('feedback.alerts.try.success')}")`)
    .click();
  await expect(added.locator('[role="alert"]')).toHaveCount(1);
  await expect(added.locator('[role="status"]')).toHaveCount(1);

  await page.locator(`#feedback button:has-text("${guide('feedback.alerts.try.clear')}")`).click();
  await expect(added.locator('bx-alert')).toHaveCount(0);

  await page
    .locator(`#feedback-states button:has-text("${guide('feedback.states.rate.try')}")`)
    .click();
  await expect(page.locator('[data-testid="limited"] [role="status"]')).toContainText(
    formatDuration(45, locale),
  );
  await page.locator(`#feedback button:has-text("${guide('feedback.alerts.try.clear')}")`).click();
  await page.evaluate(() => {
    const log: string[] = [];
    const target = document.querySelector('[data-testid="added"]');

    if (!target) throw new Error('no container for added alerts');

    (window as unknown as { alertLog: string[] }).alertLog = log;
    new MutationObserver(records => {
      for (const record of records) {
        for (const node of Array.from(record.addedNodes)) {
          if (!(node instanceof HTMLElement)) continue;
          const region = node.matches('[role="status"]')
            ? node
            : node.querySelector('[role="status"]');

          if (region) log.push(`region with ${region.childElementCount} children`);
          if (node.matches('.content')) log.push('content');
        }
      }
    }).observe(target, {
      childList: true,
      subtree: true,
    });
  });

  await page
    .locator(`#feedback button:has-text("${guide('feedback.alerts.try.success')}")`)
    .click();
  await expect(page.locator('[data-testid="added"] [role="status"] .text')).toHaveText(
    guide('feedback.alerts.try.added.success'),
  );

  const log = await page.evaluate(() => (window as unknown as { alertLog: string[] }).alertLog);

  expect(log[0]).toBe('region with 0 children');
  expect(log).toContain('content');
});
