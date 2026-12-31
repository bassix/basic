import { type Locator, type Page, expect } from '@playwright/test';

import { drainGuideRoutes, test } from '../helpers/styleguide';

test.afterEach(drainGuideRoutes);

// The flyout of a rail home (issue 2070) is placed for the content it shows, however it was opened: it starts at the
// top of its home and moves up near the bottom edge; it scrolls inside only when its content is taller than the
// viewport. The rail of the style guide specimen is the real component; its homes are scrolled to the bottom edge of
// the viewport, where a flyout placed for the small name that precedes it would be squeezed between home and edge.
const MARGIN = 8;
const HOMES = ['Content', 'Contact', 'Settings'];
const OPENINGS = ['a fresh click', 'Enter', 'hover then click', 'reopened after Escape'] as const;

/** Scrolls the home to the bottom edge or the middle of the viewport and waits until the page stands still (it may scroll smoothly). */
async function scrollTo(home: Locator, block: 'end' | 'center'): Promise<void> {
  await home.evaluate((element, where) => element.scrollIntoView({ block: where }), block);
  let last = -1;

  await expect
    .poll(async () => {
      const top = (await home.boundingBox())?.y ?? -2;
      const stable = top === last;

      last = top;

      return stable;
    })
    .toBe(true);
}

/** Ends when the home answers to the pointer: the page is bound, so its specimens no longer change their height. */
async function answers(page: Page, home: Locator): Promise<void> {
  await expect(async () => {
    await page.mouse.move(0, 0);
    await home.hover();
    await expect(page.locator('.bx-admin-rail-pop .tip')).toBeVisible({ timeout: 1000 });
  }).toPass();
}

async function open(page: Page, home: Locator, how: (typeof OPENINGS)[number]): Promise<void> {
  const tip = page.locator('.bx-admin-rail-pop .tip');
  const flyout = page.locator('.bx-admin-rail-pop .flyout');

  if (how === 'Enter') {
    await home.focus();
    await expect(tip).toBeVisible();
    await page.keyboard.press('Enter');
  } else if (how === 'hover then click') {
    // the pointer enters the home again until the page has bound it (a section that renders late takes the pointer
    // in without an enter event)
    await answers(page, home);
    await home.click();
  } else {
    await home.click();
    if (how === 'reopened after Escape') {
      await expect(flyout).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(flyout).toBeHidden();
      await home.click();
    }
  }
  await expect(flyout).toBeVisible();
  // two frames: the position of the overlay is settled
  await page.evaluate(
    () =>
      new Promise<void>(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

for (const height of [768, 600, 400]) {
  for (const name of HOMES) {
    for (const how of OPENINGS) {
      test(`the flyout of ${name} opened by ${how} is placed for its content at 1024 x ${height}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: 1024, height });
        await page.goto('/en/styleguide/templates');
        const rail = page.locator('[data-visual="admin-sidebarEntry"] .nav-rail').first();
        const home = rail.getByRole('button', { name, exact: true });

        await scrollTo(home, 'end');
        await open(page, home, how);

        const flyout = page.locator('.bx-admin-rail-pop .flyout');
        const measure = await flyout.evaluate((element: HTMLElement) => {
          const box = element.getBoundingClientRect();
          const links = [...element.querySelectorAll('a')].map(link =>
            link.getBoundingClientRect(),
          );

          return {
            top: box.top,
            bottom: box.bottom,
            height: element.offsetHeight,
            // the height the content needs: its scroll height plus the borders
            needed: element.scrollHeight + element.offsetHeight - element.clientHeight,
            scrolls: element.scrollHeight > element.clientHeight,
            hidden: links.filter(link => link.top < 0 || link.bottom > window.innerHeight).length,
            links: links.length,
          };
        });

        expect(measure.top, 'the top stays in the viewport').toBeGreaterThanOrEqual(0);
        expect(measure.bottom, 'the bottom stays in the viewport').toBeLessThanOrEqual(height);
        if (measure.needed + 2 * MARGIN <= height) {
          expect(measure.height, 'the whole content fits: no squeezing').toBeGreaterThanOrEqual(
            measure.needed - 1,
          );
          expect(measure.scrolls, 'nothing to scroll').toBe(false);
          expect(measure.hidden, `all ${measure.links} links are fully visible`).toBe(0);
        } else {
          expect(measure.scrolls, 'taller than the viewport: it scrolls inside').toBe(true);
        }
      });
    }
  }
}

test('the flyout starts at the top of its home where it fits', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/en/styleguide/templates');
  const rail = page.locator('[data-visual="admin-sidebarEntry"] .nav-rail').first();
  const home = rail.getByRole('button', { name: 'Content', exact: true });

  // the contact details of the specimens above come with the client: before that, the middle is not yet the middle
  await answers(page, home);
  await scrollTo(home, 'center');
  await home.click();

  const flyout = page.locator('.bx-admin-rail-pop .flyout');
  await expect(flyout).toBeVisible();
  await expect
    .poll(async () => {
      const [homeBox, flyoutBox] = await Promise.all([home.boundingBox(), flyout.boundingBox()]);
      return homeBox && flyoutBox ? Math.abs(flyoutBox.y - homeBox.y) : Infinity;
    })
    .toBeLessThanOrEqual(2);
});

// The home whose flyout is open shows it, however it was opened and wherever the flyout sits (the pointer may be away,
// the flyout may be shifted above its home); the current page keeps its own mark, so the two stay apart.
for (const name of ['Settings', 'Contact', 'Content']) {
  for (const how of OPENINGS) {
    test(`the ${name} home shows that its flyout is open (${how})`, async ({ page }) => {
      await page.setViewportSize({ width: 1024, height: 600 });
      await page.goto('/en/styleguide/templates');
      const rail = page.locator('[data-visual="admin-sidebarEntry"] .nav-rail').first();
      const home = rail.getByRole('button', { name, exact: true });
      const look = () =>
        home.evaluate(element => {
          const style = getComputedStyle(element);

          return `${style.backgroundColor}|${style.boxShadow}`;
        });

      await scrollTo(home, 'end');
      await page.mouse.move(0, 0);
      const closed = await look();

      await open(page, home, how);
      await page.mouse.move(0, 0);
      await expect(home).toHaveAttribute('aria-expanded', 'true');
      await expect.poll(look).not.toBe(closed);
      const shadow = (await look()).split('|')[1] ?? '';

      expect(shadow, 'a line around the open home').not.toBe('none');
      // the line is the outline role (3:1 on the fills it sits on), not the faint divider: compare the colour itself
      const colours = await page.evaluate(() => {
        const probe = document.createElement('i');
        const read = (token: string) => {
          probe.style.color = `var(--bx-${token})`;
          document.querySelector('.nav-rail')?.append(probe);
          const value = getComputedStyle(probe).color;

          probe.remove();

          return value;
        };

        return { outline: read('outline'), divider: read('outline-variant') };
      });

      expect(shadow, `the line has the outline colour ${colours.outline}`).toContain(
        colours.outline,
      );
      expect(colours.outline).not.toBe(colours.divider);
    });
  }
}
