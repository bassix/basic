import { expect } from '@playwright/test';

import { gotoHydrated } from '../helpers/browser';
import { drainGuideRoutes, test } from '../helpers/styleguide';

test.afterEach(drainGuideRoutes);

for (const scheme of ['light', 'dark'] as const) {
  test(`footer text keeps its role colour on bands in ${scheme}`, {
    tag: '@starter-demo',
  }, async ({ page, context }) => {
    await context.addCookies([{ name: 'bx_scheme', value: scheme, url: 'http://localhost' }]);
    await gotoHydrated(page, '/en/styleguide/templates#site-footer-options');
    for (const example of ['surface', 'band-dark', 'brand-row']) {
      const footer = page.locator(`[data-testid="footer-options-${example}"] bx-public-footer`);
      await expect(footer.locator('.credit a .name')).toHaveText('Example Agency');
      const samples = await footer.evaluate(node => {
        const checks: [string, string][] = [
          ['.copyright', '--bx-on-surface'],
          ['.credit a > span:first-child', '--bx-on-surface'],
          ['.operator-column .name', '--bx-on-surface'],
          ['.operator-column .card p:not(.website)', '--bx-on-surface'],
          ['h2', '--bx-heading'],
        ];
        const bandCredit = node.querySelector('[data-surface] .credit a .name');
        if (bandCredit) checks.push(['[data-surface] .credit a .name', '--bx-link']);
        return checks.flatMap(([selector, role]) =>
          Array.from(node.querySelectorAll(selector), element => {
            const probe = document.createElement('span');
            probe.style.color = `var(${role})`;
            element.append(probe);
            const expected = getComputedStyle(probe).color;
            probe.remove();
            // An inverse bottom bar deliberately keeps its independent foreground pair.
            const inverse = element.closest('.bar-band:not([data-surface])');
            return {
              selector,
              actual: getComputedStyle(element).color,
              expected: inverse ? getComputedStyle(inverse).color : expected,
            };
          }),
        );
      });
      for (const sample of samples) expect(sample.actual, sample.selector).toBe(sample.expected);
    }
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`footer options reflow at the shell breakpoints in ${scheme}`, {
    tag: '@starter-demo',
  }, async ({ page, context }) => {
    await context.addCookies([{ name: 'bx_scheme', value: scheme, url: 'http://localhost' }]);
    await gotoHydrated(page, '/en/styleguide/templates#site-footer-options');
    await expect(page.locator('html')).toHaveAttribute('data-scheme', scheme);
    for (const width of [390, 639, 640, 767, 768, 1023, 1024, 1440, 3840]) {
      await page.setViewportSize({ width, height: 900 });
      for (const surface of ['surface', 'band-dark']) {
        const footer = page.locator(`[data-testid="footer-options-${surface}"] bx-public-footer`);
        await expect(footer).toHaveAttribute('data-footer-surface', surface);
        await expect(footer).not.toHaveAttribute('data-surface');
        if (surface === 'band-dark') {
          await expect(footer.locator('.main')).toHaveAttribute('data-surface', 'band-dark');
        } else {
          await expect(footer.locator('.main')).not.toHaveAttribute('data-surface', 'band-dark');
        }
        const block = footer.locator('bx-operator-block');
        const { columns, rem } = await block.evaluate(node => ({
          columns: getComputedStyle(node).gridTemplateColumns.split(' ').length,
          rem:
            (node.closest('.main')?.clientWidth ?? 0) /
            Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
        }));
        // the row layout follows the width of the footer itself: one column below 40 rem, two below 56 rem, all four after
        expect({ width, surface, columns }).toEqual({
          width,
          surface,
          columns: rem < 40 ? 1 : rem < 56 ? 2 : 4,
        });
        await expect(footer.locator('bx-logo svg.compact')).toBeVisible({ visible: width < 640 });
        await expect(footer.locator('bx-logo svg.regular')).toBeVisible({ visible: width >= 640 });
        expect(await footer.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
        const claimSpace = await footer.locator('.brand-row:has(> .claim)').evaluate(node => {
          const claim = node.querySelector('.claim');
          const css = getComputedStyle(node);
          const box = claim?.getBoundingClientRect();
          const others = Array.from(node.children).filter(child => {
            const other = child.getBoundingClientRect();
            return (
              child !== claim &&
              box !== undefined &&
              other.bottom > box.top &&
              other.top < box.bottom
            );
          });
          const available =
            node.getBoundingClientRect().width -
            (css.flexDirection === 'row'
              ? others.reduce((sum, child) => sum + child.getBoundingClientRect().width, 0) +
                others.length * Number.parseFloat(css.columnGap)
              : 0);
          return { available, used: claim?.getBoundingClientRect().width ?? 0 };
        });
        expect(claimSpace.used).toBeCloseTo(claimSpace.available, 0);
        const geometry = await footer.locator('.base').evaluate(node => {
          const css = getComputedStyle(node);
          const root = getComputedStyle(document.documentElement);
          const unit =
            Number.parseFloat(root.getPropertyValue('--bx-space-unit')) *
            Number.parseFloat(root.fontSize);
          return {
            top: Number.parseFloat(css.paddingTop) / unit,
            bottom: Number.parseFloat(css.paddingBottom) / unit,
            gap: Number.parseFloat(css.rowGap) / unit,
          };
        });
        expect(geometry).toEqual({ top: 3, bottom: 3, gap: 2 });
        const roles = await footer.evaluate(node => {
          const main = getComputedStyle(node.querySelector('.main') ?? node);
          const bar = getComputedStyle(node.querySelector('.bar-band') ?? node);
          const language = getComputedStyle(node.querySelector('bx-language-switch a') ?? node);
          const probe = document.createElement('span');
          probe.style.color = 'var(--bx-inverse-on-surface)';
          node.append(probe);
          const inverse = getComputedStyle(probe).color;
          probe.remove();
          return { main: main.color, language: language.color, bar: bar.color, inverse };
        });
        if (surface === 'band-dark') {
          expect(roles.language).toBe(roles.main);
          expect(roles.bar).toBe(roles.inverse);
        }
      }
    }
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`footer brand row and muted links by footer width in ${scheme}`, {
    tag: '@starter-demo',
  }, async ({ page, context }) => {
    await context.addCookies([{ name: 'bx_scheme', value: scheme, url: 'http://localhost' }]);
    await gotoHydrated(page, '/en/styleguide/templates#site-footer-options');
    await expect(page.locator('html')).toHaveAttribute('data-scheme', scheme);
    const footer = page.locator('[data-testid="footer-options-brand-row"] bx-public-footer');
    let wide = 0;
    // the style guide column is at most about 65rem wide: 'wide' widens the example frame to 84rem to reach 72rem
    for (const [width, widened] of [
      [390, false],
      [1024, false],
      [1440, false],
      [3840, false],
      [1440, true],
    ] as const) {
      await page.setViewportSize({ width, height: 900 });
      await footer.evaluate((node, wide) => {
        const frame = node.closest<HTMLElement>('.frame');
        if (frame !== null) {
          frame.style.width = wide ? '84rem' : '';
          frame.style.maxWidth = wide ? 'none' : '';
        }
      }, widened);
      const state = await footer.evaluate(node => {
        const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
        const top = (selector: string): number =>
          node.querySelector(selector)?.getBoundingClientRect().top ?? Number.NaN;
        const font = (selector: string): number =>
          Number.parseFloat(getComputedStyle(node.querySelector(selector) ?? node).fontSize);
        const color = (selector: string): string =>
          getComputedStyle(node.querySelector(selector) ?? node).color;
        const link = node.querySelector('.contact-column .link');
        const legal = node.querySelector('.legal-link');
        const numbers = Array.from(node.querySelectorAll('.contact-column .value[href^="tel:"]'));
        return {
          rem: (node.querySelector('.main')?.clientWidth ?? 0) / rem,
          sideways: node.scrollWidth > node.clientWidth,
          logoTop: top('bx-logo'),
          columnsTop: top('.columns-region'),
          sameLine: Math.abs(top('.contact-column dt') - top('.contact-column dd')) < 4,
          numbersOnOneLine:
            numbers.length > 0 &&
            numbers.every(number => {
              const lineHeight = Number.parseFloat(getComputedStyle(number).lineHeight);
              return number.getBoundingClientRect().height <= lineHeight + 0.5;
            }),
          claimTop: top('.claim'),
          columnsBelowLogo:
            (node.querySelector('bx-operator-block')?.getBoundingClientRect().top ?? 0) >=
            (node.querySelector('bx-logo')?.getBoundingClientRect().bottom ?? 0),
          underline: link === null ? '' : getComputedStyle(link).textDecorationLine,
          linkColor: color('.contact-column .link'),
          legalColor: color('.legal-link'),
          headingSize: font('.legal-column h2'),
          linkSize: font('.legal-link'),
          legalFound: legal !== null,
        };
      });
      expect(state.sideways).toBe(false);
      expect(state.underline).toBe('none');
      expect(state.linkColor).toBe(state.legalColor);
      expect(state.headingSize).toBe(state.linkSize);
      if (state.rem >= 72) {
        wide = wide === 0 ? width : wide;
        expect(widened).toBe(true);
        expect(Math.abs(state.logoTop - state.columnsTop)).toBeLessThan(2);
        expect(Math.abs(state.claimTop - state.columnsTop)).toBeLessThan(2);
        expect(state.sameLine).toBe(true);
        expect(state.numbersOnOneLine).toBe(true);
      } else {
        expect(state.columnsBelowLogo).toBe(true);
      }
    }
    // only the widened example reaches 72rem; the natural widths show the stacked brand
    expect(wide).toBe(1440);
  });
}

// Keep numbers inside their column even when the frame is wider than the style guide.
for (const [example, rem, locale = 'de'] of [
  ['surface', 56],
  ['surface', 72],
  ['band-dark', 56],
  ['brand-row', 72],
  ['brand-row', 76],
  ['brand-row', 80],
  ['brand-row', 76, 'en'],
  ['brand-row', 80, 'en'],
  // text labels in four equal columns (below 72rem the brand stays above): the longest labels, with the WhatsApp chat link
  ['brand-row', 57],
  ['brand-row', 60],
  ['brand-row', 64],
  ['brand-row', 68],
] as const) {
  test(`footer ${example} has no horizontal overflow at a footer width of ${String(rem)}rem in ${locale === 'de' ? 'German' : 'English'}`, {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await gotoHydrated(page, `/${locale}/styleguide/templates#site-footer-options`);
    await page.setViewportSize({ width: 1600, height: 900 });
    const footer = page.locator(`[data-testid="footer-options-${example}"] bx-public-footer`);
    const result = await footer.evaluate((node, wanted) => {
      const unit = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      const frame = node.closest<HTMLElement>('.frame');
      const main = node.querySelector<HTMLElement>('.main');
      if (frame === null || main === null) throw new Error('footer example not found');
      frame.style.maxWidth = 'none';
      frame.style.width = `${String(wanted + 8)}rem`;
      const extra = frame.clientWidth - main.clientWidth;
      frame.style.width = `${String(wanted * unit + extra)}px`;
      const cell = node.querySelector<HTMLElement>('.contact-column');
      const numbers = Array.from(
        node.querySelectorAll<HTMLElement>('.contact-column .value[href^="tel:"]'),
      );
      return {
        measured: main.clientWidth / unit,
        aligned: numbers.every(number => {
          const value = number.closest('dd');
          const label = value?.previousElementSibling;
          return (
            value &&
            label &&
            Math.abs(label.getBoundingClientRect().top - value.getBoundingClientRect().top) < 4
          );
        }),
        footerOverflow: node.scrollWidth > node.clientWidth,
        cellOverflow: cell === null ? true : cell.scrollWidth > cell.clientWidth,
        numbersInside:
          numbers.length > 0 &&
          numbers.every(
            link =>
              cell !== null &&
              link.getBoundingClientRect().right <= cell.getBoundingClientRect().right + 1,
          ),
      };
    }, rem);
    expect(result.measured).toBeCloseTo(rem, 0);
    expect(result.footerOverflow).toBe(false);
    expect(result.cellOverflow).toBe(false);
    expect(result.numbersInside).toBe(true);
    if (example === 'brand-row' && rem >= 76) expect(result.aligned).toBe(true);
  });
}

test('brand language links keep the localized destination and remember the selected language', {
  tag: '@starter-demo',
}, async ({ page, context }) => {
  await gotoHydrated(page, '/en/styleguide/templates#site-footer-options');
  const footer = page.locator('[data-testid="footer-options-surface"] bx-public-footer');
  await expect(footer.locator('bx-language-switch')).toHaveCount(1);
  const german = footer.locator('.brand-row a[hreflang="de"]');
  await expect(german).toHaveAttribute('href', '/de/styleguide/templates#site-footer-options');
  await german.click();
  await expect(page).toHaveURL(/\/de\/styleguide\/templates#site-footer-options$/);
  await expect
    .poll(async () => (await context.cookies()).find(cookie => cookie.name === 'bx_lang')?.value)
    .toBe('de');
  await expect(footer.locator('a[aria-current="true"]')).toHaveAttribute('hreflang', 'de');
});
