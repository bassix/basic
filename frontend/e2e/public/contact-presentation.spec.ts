import { expect, test } from '@playwright/test';

import { setScheme } from '../helpers/axe';
import { gotoHydrated } from '../helpers/browser';
import { requireModules } from '../helpers/modules';

test('contact identity rows and field gaps follow the presentation options in both schemes', {
  tag: '@starter-demo',
}, async ({ page, request }) => {
  await requireModules(request, test.info(), ['contact']);
  await gotoHydrated(page, '/en/contact');
  const form = page.locator('bx-contact-form form');
  await expect(form).not.toHaveAttribute('data-name-email-row');
  await expect(form).not.toHaveAttribute('data-field-gap');
  for (const scheme of ['light', 'dark'] as const) {
    await setScheme(page, scheme);
    for (const width of [390, 639, 640, 767, 768, 1023, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [option, breakpoint] of [
        ['sm', 640],
        ['md', 768],
        ['lg', 1024],
        ['never', Infinity],
      ] as const) {
        // Jest verifies the provider-to-attribute binding and unchanged POST. This exercises the real compiled CSS.
        await form.evaluate(
          (node, value) => node.setAttribute('data-name-email-row', value),
          option,
        );
        const fields = await form.locator('.identity').evaluateAll(nodes =>
          nodes.map(node => ({
            top: node.getBoundingClientRect().top,
            width: node.getBoundingClientRect().width,
          })),
        );
        expect(fields).toHaveLength(2);
        expect(Math.abs((fields[0]?.top ?? 0) - (fields[1]?.top ?? 0)) < 1).toBe(
          width >= breakpoint,
        );
      }
    }
    for (const [option, gap] of [
      ['compact', 4],
      ['roomy', 8],
    ] as const) {
      await form.evaluate((node, value) => node.setAttribute('data-field-gap', value), option);
      const actual = await form.evaluate(node => {
        const css = getComputedStyle(node);
        const unit =
          Number.parseFloat(css.getPropertyValue('--bx-space-unit')) *
          Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
        return {
          row: Number.parseFloat(css.rowGap) / unit,
          column: Number.parseFloat(css.columnGap) / unit,
        };
      });
      expect(actual).toEqual({ row: gap, column: gap });
    }
    await expect(form).toHaveAttribute('action', '/contact');
    await expect(form.locator('.identity input')).toHaveCount(2);
  }
});
