import { expect } from '@playwright/test';

import { baselineOffsets } from '../helpers/baseline';
import { gotoHydrated } from '../helpers/browser';
import { FIRST_LOCALE } from '../helpers/site-languages';
import { drainGuideRoutes, test } from '../helpers/styleguide';
import { styleguideText } from '../helpers/styleguide-text';

test.afterEach(drainGuideRoutes);

for (const width of [390, 1024, 1440, 3840]) {
  test(`contact card, list and footer keep WhatsApp sized, aligned and rows equal at ${width}px`, {
    tag: '@starter-demo',
  }, async ({ page, context, baseURL }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 900 });
    for (const scheme of ['light', 'dark']) {
      await context.addCookies([
        { name: 'bx_scheme', value: scheme, url: baseURL ?? 'http://localhost:10252' },
      ]);
      for (const surface of ['card', 'list', 'footer']) {
        await gotoHydrated(
          page,
          surface === 'list'
            ? '/en/styleguide/components/data#contact'
            : `/en/styleguide/templates#${surface === 'card' ? 'site-contact-card' : 'site-footer-options'}`,
        );
        const contacts = page
          .locator(
            surface === 'card'
              ? '#site-contact-card .contacts'
              : surface === 'list'
                ? '#contact bx-public-contacts dl'
                : '[data-testid="footer-options-surface"] .contact-column .details',
          )
          .first();
        const chat = contacts.locator('.chat');
        await expect(chat).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const layout = await chat.evaluate(node => {
          const number = node.previousElementSibling;
          const icon = node.querySelector('bx-icon');
          const svg = icon?.querySelector('svg');
          const row = node.parentElement;
          const previousRow = row?.matches('li')
            ? row.previousElementSibling
            : row?.closest('.detail')?.previousElementSibling?.querySelector('dd');
          if (!number || !icon || !svg || !row || !previousRow) {
            throw new Error('Missing contact row');
          }
          const value = number.getBoundingClientRect();
          const glyph = icon.getBoundingClientRect();
          const target = node.getBoundingClientRect();
          // The generated spacing token is in rem; bounding boxes are in CSS pixels.
          const unit =
            Number.parseFloat(getComputedStyle(node).getPropertyValue('--bx-space-unit')) *
            Number.parseFloat(getComputedStyle(node.ownerDocument.documentElement).fontSize);
          return {
            gap: target.left - value.right,
            visibleGap: glyph.left - value.right,
            expectedGap: unit * 2,
            centerOffset: Math.abs(glyph.top + glyph.height / 2 - value.top - value.height / 2),
            rowHeight: row.getBoundingClientRect().height,
            previousHeight: previousRow.getBoundingClientRect().height,
            targetWidth: target.width,
            targetHeight: target.height,
            iconWidth: glyph.width,
            iconHeight: glyph.height,
            svgWidth: svg.getBoundingClientRect().width,
            svgHeight: svg.getBoundingClientRect().height,
            expectedIconSize: unit * 5,
          };
        });
        expect(layout.gap).toBe(layout.expectedGap);
        expect(Math.abs(layout.visibleGap - layout.expectedGap)).toBeLessThanOrEqual(1);
        expect(layout.centerOffset).toBeLessThanOrEqual(1);
        expect(layout.rowHeight).toBe(layout.previousHeight);
        expect(layout.targetWidth).toBeGreaterThanOrEqual(40);
        expect(layout.targetHeight).toBeGreaterThanOrEqual(40);
        expect(layout.iconWidth).toBe(layout.expectedIconSize);
        expect(layout.iconHeight).toBe(layout.expectedIconSize);
        expect(layout.svgWidth).toBe(layout.expectedIconSize);
        expect(layout.svgHeight).toBe(layout.expectedIconSize);
      }
    }
  });
}

// Issue 3072: from sm on the label stands beside its value, in a smaller type, and both share the first baseline.
test('the labels of the contact list stand on the line of their values', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoHydrated(page, '/en/styleguide/components/data#contact');
  const list = page.locator('#contact bx-public-contacts dl').first();
  await expect(list.locator('.chat')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const step = async (name: string): Promise<void> => {
    const rows = await baselineOffsets(list);
    expect(rows.length, name).toBeGreaterThan(1);
    expect(Math.max(...rows), name).toBeLessThanOrEqual(1);
  };

  await step('one line, with the WhatsApp icon in the last row');
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await step('text at 200 %');
  await page.evaluate(() => (document.documentElement.style.fontSize = ''));
  const link = list.locator('.link').last();
  const { height } = (await link.boundingBox()) ?? { height: 0 };
  await link.evaluate(node => (node.textContent = 'a-long-address-'.repeat(20)));
  expect((await link.boundingBox())?.height ?? 0).toBeGreaterThan(height * 1.5);
  await step('a value of several lines');
});

test('radio layouts retain native Tab, arrows and Space while long choices wrap', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/forms#forms-radio-layout`);
  for (const layout of ['row', 'column']) {
    const group = page.locator(`[data-testid="radio-layout-${layout}"]`);
    const choices = group.getByRole('radio');
    const first = choices.nth(0);
    const second = choices.nth(1);
    await first.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(first).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(second).toBeChecked();
    await expect(second).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(first).toBeChecked();
    await second.focus();
    await page.keyboard.press('Space');
    await expect(second).toBeChecked();
    await expect(choices.nth(2)).toBeDisabled();
    expect(
      await group.locator('.choices').evaluate(node => getComputedStyle(node).flexDirection),
    ).toBe(layout === 'row' ? 'row' : 'column');
    await group
      .locator('.text')
      .first()
      .evaluate(node => {
        node.textContent =
          'A long choice with anUnbrokenWordThatMustStayInsideTheLabelAtNarrowWidths';
      });
    expect(await group.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    expect(
      await group
        .locator('.row')
        .first()
        .evaluate(node => {
          const control = node.querySelector('input')?.getBoundingClientRect();
          const label = node.getBoundingClientRect();
          return (
            control !== undefined && control.left >= label.left && control.right <= label.right
          );
        }),
    ).toBe(true);
    await expect(group.locator('legend')).toHaveText(
      styleguideText(FIRST_LOCALE, 'forms.choices.reply'),
    );
  }
});
