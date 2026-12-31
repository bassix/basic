import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

import { expect } from '@playwright/test';

import { contrastRatio } from '../../libs/core/basics/contrast';
import {
  AXE_TEST_TIMEOUT_MS,
  expectNoAxeViolations,
  setScheme,
  useSystemScheme,
} from '../helpers/axe';
import { gotoHydrated, test as shellTest } from '../helpers/browser';
import { isEarlyFormBootstrap } from '../helpers/early-form';
import { REAL_ADMIN } from '../helpers/real-admin';
import { FIRST_LOCALE } from '../helpers/site-languages';
import { drainGuideRoutes, test } from '../helpers/styleguide';
import { styleguideTokens } from '../helpers/styleguide-tokens';

test.afterEach(drainGuideRoutes);

test('contact link styles keep their decoration states and focus ring on a dark surface', async ({
  page,
}) => {
  await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/components/data`);
  const plainList = page.getByTestId('contact-plain');
  const plain = plainList.locator('a').first();
  const defaultLink = page.getByTestId('contact-default').locator('a').first();

  for (const preference of ['light', 'dark'] as const) {
    await useSystemScheme(page, preference);
    const roles = await plainList.evaluate(element => {
      const probe = document.createElement('span');
      element.append(probe);
      probe.style.color = 'var(--bx-on-band-dark-link)';
      const link = getComputedStyle(probe).color;
      probe.style.color = 'var(--bx-on-band-dark)';
      const focus = getComputedStyle(probe).color;
      probe.remove();
      return { link, focus };
    });
    await expect(plain).toHaveCSS('color', roles.link);
    for (const [link, restingDecoration] of [
      [defaultLink, 'underline'],
      [plain, 'none'],
    ] as const) {
      await page.mouse.move(0, 0);
      await link.evaluate(element => element.blur());
      await expect(link).toHaveCSS('text-decoration-line', restingDecoration);
      await link.hover();
      await expect(link).toHaveCSS('text-decoration-line', 'underline');
      await page.mouse.move(0, 0);
      await page.keyboard.press('Tab');
      await link.focus();
      await expect(link).toBeFocused();
      await expect(link).toHaveCSS('text-decoration-line', 'underline');
      await expect(link).toHaveCSS('outline-style', 'solid');
      await expect(link).toHaveCSS('outline-width', '2px');
    }
    await expect(plain).toHaveCSS('outline-color', roles.focus);
  }
});

test('the document root and typography guide use the configured font smoothing', async ({
  page,
}) => {
  await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/basics`);
  const data = (await styleguideTokens()) as { typography?: { smoothing: 'auto' | 'antialiased' } };
  const smoothing = data.typography?.smoothing ?? 'auto';
  await expect(page.locator('html')).toHaveCSS('-webkit-font-smoothing', smoothing);
  await expect(page.locator('#basics-typography code').first()).toHaveText(
    `typography.smoothing: '${smoothing}'`,
  );
});

test('the admin document root shares the configured font smoothing', async ({ page }) => {
  test.skip(
    process.env['E2E_NATIVE_MAIL'] !== '1',
    'Requires the admin stack of the native E2E jobs.',
  );
  await page.goto(new URL('login', REAL_ADMIN).href);
  const data = (await styleguideTokens()) as { typography?: { smoothing: 'auto' | 'antialiased' } };
  await expect(page.locator('html')).toHaveCSS(
    '-webkit-font-smoothing',
    data.typography?.smoothing ?? 'auto',
  );
});

shellTest.describe('antialiased configuration', () => {
  shellTest.use({ storageState: { cookies: [], origins: [] } });
  for (const app of ['public', 'admin'] as const) {
    shellTest(
      `the ${app} public shell applies the antialiased configuration fixture on its root`,
      async ({ page }) => {
        shellTest.skip(
          app === 'admin' && process.env['E2E_NATIVE_MAIL'] !== '1',
          'Requires the admin stack of the native E2E jobs.',
        );
        // Compile in plain Node so the token generator's ESM imports bypass Playwright's TS loader.
        const fixture = join(__dirname, '../../tools/tokens/typography-fixture.mjs');
        const css = execFileSync(process.execPath, [fixture, app], { encoding: 'utf8' });
        let served = 0;
        await page.route(/\/styles(?:-[^/?]+)?\.css(?:\?.*)?$/, async route => {
          served += 1;
          await route.fulfill({ contentType: 'text/css', body: css });
        });
        await page.goto(app === 'public' ? `/${FIRST_LOCALE}` : new URL('login', REAL_ADMIN).href);
        await expect(
          page.locator(app === 'public' ? 'bx-public-header' : 'bx-admin-login'),
        ).toBeVisible();
        await expect(page.locator('html')).toHaveCSS('-webkit-font-smoothing', 'antialiased');
        expect(served).toBeGreaterThan(0);
      },
    );
  }
});

// Tagged: the fixture is the starter's German legal text and its `lang="de"` hyphenation (issue 2156).
test('legal navigation and table labels wrap without automatic hyphenation', {
  tag: '@starter-demo',
}, async ({ page }) => {
  const unbreakable = 'UntrennbarerNavigationswert'.repeat(8);
  await gotoHydrated(page, '/de');
  await page.route('**/api/legal/de/privacy', route =>
    route.fulfill({
      json: {
        slug: 'privacy',
        locale: 'de',
        title: 'Datenschutz',
        bodyHtml:
          '<h2>Zusätzliche Dienste und internationale Verarbeitung</h2>' +
          '<p>Informationen zur Verarbeitung personenbezogener Daten.</p>' +
          `<nav aria-label="Weitere Abschnitte"><ul><li><a href="#section-1">${unbreakable}</a></li></ul></nav>` +
          '<table><tbody><tr><td>Anmeldung</td>' +
          '<td><ul><li>Informationen zur <a href="#section-1">internationalen Verarbeitung</a>' +
          ' personenbezogener Daten.</li></ul></td></tr>' +
          `<tr><td><a href="#section-1">${unbreakable}</a></td>` +
          '<td>Personenbezogene Daten</td></tr>' +
          '</tbody></table>' +
          `<table><tbody><tr><td><code>${unbreakable}</code></td></tr></tbody></table>`,
        updatedAt: '2026-12-02T00:00:00Z',
      },
    }),
  );
  await page.locator('bx-public-footer .legal-column a[href="/de/datenschutz"]').click();
  const legal = page.locator('bx-legal-layout');
  await expect(legal.locator('.entries a').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    if (width === 390) await legal.locator('bx-accordion-item summary').click();
    const index = legal.locator(`nav.${width === 1440 ? 'aside' : 'disclosure'} .entries a`);
    await expect(index).toBeVisible();
    const table = legal.locator('bx-rich-text table').first();
    const labels = table.locator('tbody td:first-child');
    const link = legal.locator('bx-rich-text nav li > a');
    const proseLink = legal.locator('bx-rich-text td li > a');
    for (const target of [index, link]) {
      await expect(target).toHaveCSS('hyphens', 'none');
      await expect(target).toHaveCSS('overflow-wrap', 'break-word');
    }
    for (const label of await labels.all()) {
      await expect(label).toHaveCSS('hyphens', 'none');
      await expect(label).toHaveCSS('overflow-wrap', 'break-word');
    }
    await expect(proseLink).toHaveCSS('hyphens', 'auto');
    await expect(labels.last().locator('a')).toHaveCSS('hyphens', 'none');
    await expect(labels.last().locator('a')).toHaveCSS('overflow-wrap', 'break-word');
    // Range boxes measure the rendered text, including inline links whose clientWidth is zero.
    for (const target of [index, link, proseLink, ...(await labels.all())]) {
      const fragments = await target.evaluate(element => {
        const container = element.closest('td, li');
        if (!container) throw new Error('The text needs a containing cell or list item.');
        const box = container.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(element);
        return [...range.getClientRects()]
          .filter(rect => rect.width > 0 && rect.height > 0)
          .map(rect => ({ left: rect.left - box.left, right: rect.right - box.right }));
      });
      expect(fragments.length).toBeGreaterThan(0);
      for (const fragment of fragments) {
        expect(fragment.left).toBeGreaterThanOrEqual(-1);
        expect(fragment.right).toBeLessThanOrEqual(1);
      }
    }
    const lineCount = async (target: typeof link): Promise<number> =>
      target.evaluate(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
      });
    expect(await lineCount(link)).toBeGreaterThan(1);
    await expect(table).toHaveCSS('table-layout', 'auto');
    if (width === 390) {
      expect(await lineCount(labels.first())).toBe(1); // Anmeldung must not become An-meldung.
      // Test a constrained label separately; keep the production automatic table layout.
      await labels.last().evaluate(element => {
        element.style.maxWidth = '0';
      });
      try {
        expect(await lineCount(labels.last())).toBeGreaterThan(1); // The oversized compound wraps without hyphens.
        const overflow = await labels
          .last()
          .evaluate(element => element.scrollWidth - element.clientWidth);
        expect(overflow).toBeLessThanOrEqual(1);
      } finally {
        await labels.last().evaluate(element => {
          element.style.removeProperty('max-width');
        });
      }
    }
    // Unconstrained code retains its intrinsic width and scrolls inside the real rich-text wrapper.
    const wideTable = legal.locator('bx-rich-text table').last();
    const scrollBox = legal.locator('bx-rich-text .table-scroll').last();
    await expect(wideTable).toHaveCSS('table-layout', 'auto');
    await expect(scrollBox).toHaveCSS('overflow-x', 'auto');
    const scrolling = await scrollBox.evaluate(element => {
      element.scrollLeft = 0;
      const table = element.querySelector('table');
      if (!table) throw new Error('The scrolling region needs its rich-text table.');
      const before = table.getBoundingClientRect().left;
      element.scrollLeft = element.scrollWidth;
      const box = element.getBoundingClientRect();
      return {
        excess: element.scrollWidth - element.clientWidth,
        offset: element.scrollLeft,
        movement: before - table.getBoundingClientRect().left,
        left: box.left,
        right: box.right,
        viewport: document.documentElement.clientWidth,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    expect(scrolling.excess).toBeGreaterThan(0);
    expect(scrolling.offset).toBeGreaterThan(0);
    expect(scrolling.movement).toBeCloseTo(scrolling.offset, 0);
    expect(scrolling.left).toBeGreaterThanOrEqual(-1);
    expect(scrolling.right).toBeLessThanOrEqual(scrolling.viewport + 1);
    expect(scrolling.pageOverflow).toBeLessThanOrEqual(1);
  }
});

test('declared project colour roles appear with both scheme values in the colour table', async ({
  page,
}) => {
  const data = await styleguideTokens();
  const preset = data.presets.find(item => item.id === 'basic');
  if (!preset) throw new Error('Missing default token preset');
  const roles = Object.keys(preset.schemes.light).filter(role => /^(on-)?project-/.test(role));

  await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/basics`);
  const guide = page.locator('bx-styleguide-colors');
  const header = guide.getByText('project.colors', { exact: true });
  if (roles.length === 0) {
    await expect(header).toHaveCount(0);
    return;
  }
  await expect(header).toBeVisible();
  for (const role of roles) {
    const heading = page
      .locator('th[scope="row"] > code')
      .filter({ hasText: new RegExp(`^${role}$`) });
    const row = guide.locator('tr').filter({ has: heading });
    await expect(row).toContainText(`--bx-${role}`);
    for (const scheme of ['light', 'dark'] as const) {
      const colors: Record<string, { hex: string }> = preset.schemes[scheme];
      const color = colors[role];
      if (!color) throw new Error(`Missing ${scheme} value for ${role}`);
      await expect(row).toContainText(color.hex);
    }
  }
});

test('a project surface container gives core controls the shared on-band roles in both schemes', async ({
  page,
}) => {
  await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/components/data`);
  await expect(page.locator('bx-styleguide-contact bx-contact-link a').first()).toBeVisible();
  for (const preference of ['light', 'dark'] as const) {
    await useSystemScheme(page, preference);
    const result = await page.evaluate(() => {
      const container = document.createElement('section');
      container.setAttribute('data-surface', 'band-dark');
      // Move real rendered specimens, including their Angular style attributes, into a project-like container.
      for (const selector of [
        'bx-chip',
        'bx-card bx-button',
        'bx-styleguide-contact bx-contact-link',
      ]) {
        const specimen = document.querySelector(selector);
        if (!specimen) throw new Error(`Missing surface specimen: ${selector}`);
        container.append(specimen.cloneNode(true));
      }
      const link = document.createElement('a');
      link.href = '/en/contact';
      link.textContent = 'Surface link';
      container.append(link);
      document.body.append(container);
      const color = (value: string): string => {
        const probe = document.createElement('span');
        probe.style.color = `var(${value})`;
        container.append(probe);
        const result = getComputedStyle(probe).color;
        probe.remove();
        return result;
      };
      const chip = container.querySelector('.chip');
      const button = container.querySelector('.button');
      const contact = container.querySelector('bx-contact-link a');
      if (!chip || !button || !contact) throw new Error('Missing compiled core controls');
      const result = {
        chip: getComputedStyle(chip).color,
        button: getComputedStyle(button).color,
        link: getComputedStyle(link).color,
        contact: getComputedStyle(contact).color,
        foreground: color('--bx-on-band-dark'),
        accent: color('--bx-on-band-dark-link'),
      };
      container.remove();
      return result;
    });
    expect(result.chip).toBe(result.foreground);
    expect(result.button).toBe(result.accent);
    expect(result.link).toBe(result.accent);
    expect(result.contact).toBe(result.accent);
  }
});

test('the closing gradient uses the checked band roles in both schemes', async ({ page }) => {
  await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/components/data`);
  const band = page.locator('[data-testid="closing-gradient-example"] .closing');
  for (const preference of ['light', 'dark'] as const) {
    await useSystemScheme(page, preference);
    await expect(band).toBeVisible();
    const colors = await band.evaluate(element => {
      const style = getComputedStyle(element);
      return {
        image: style.backgroundImage,
        from: style.getPropertyValue('--bx-band-dark').trim(),
        to: style.getPropertyValue('--bx-band-dark-end').trim(),
        text: style.color,
      };
    });
    expect(colors.image).toContain('linear-gradient(120deg');
    await expect(band.locator('h2')).toHaveCSS('color', colors.text);
    expect(colors.from).not.toBe('');
    expect(colors.to).not.toBe('');
  }
});

test('hovered chips keep text, counts and borders readable across a dark-band gradient', async ({
  page,
}) => {
  const tokenData = await styleguideTokens();
  await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/components/data`);
  await expect(page.locator('bx-chip a.chip:has(.count)').first()).toBeVisible();
  for (const preference of ['light', 'dark'] as const) {
    const scheme = await useSystemScheme(page, preference);
    for (const preset of tokenData.presets) {
      await page.evaluate(roles => {
        const container = document.createElement('section');
        container.id = 'hovered-chip-surface';
        container.setAttribute('data-surface', 'band-dark');
        for (const [name, role] of Object.entries(roles)) {
          if (!name.startsWith('band-') && !name.startsWith('on-band-')) continue;
          container.style.setProperty(`--bx-${name}`, 'css' in role ? String(role.css) : role.hex);
        }
        // Exercise the optional fill even when the starter token file leaves it absent.
        if (!container.style.getPropertyValue('--bx-on-band-dark-fill')) {
          container.style.setProperty(
            '--bx-on-band-dark-fill',
            'color-mix(in srgb, var(--bx-on-band-dark) 6%, transparent)',
          );
        }
        container.style.backgroundImage =
          'linear-gradient(120deg in oklab, var(--bx-band-dark), var(--bx-band-dark-end))';
        const specimen = document.querySelector('bx-chip:has(a.chip .count)');
        if (!specimen) throw new Error('Missing linked chip with secondary count');
        container.append(specimen.cloneNode(true));
        document.body.append(container);
      }, preset.schemes[scheme]);
      const container = page.locator('#hovered-chip-surface');
      const chip = container.locator('a.chip');
      await chip.hover();
      // Wait for the real hover transition to finish rather than measuring an intermediate colour.
      await chip.evaluate(async node => {
        await Promise.all(node.getAnimations().map(animation => animation.finished));
      });
      const samples = await chip.evaluate(node => {
        const surface = node.closest<HTMLElement>('[data-surface]');
        const count = node.querySelector('.count');
        if (!surface || !count) throw new Error('Missing band or count');
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Missing colour compositor');
        const probe = document.createElement('span');
        surface.append(probe);
        const color = (value: string): string => {
          probe.style.color = value;
          return getComputedStyle(probe).color;
        };
        const hex = (background: string, foreground?: string): string => {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = background;
          context.fillRect(0, 0, 1, 1);
          if (foreground !== undefined) {
            context.fillStyle = foreground;
            context.fillRect(0, 0, 1, 1);
          }
          return `#${Array.from(context.getImageData(0, 0, 1, 1).data)
            .slice(0, 3)
            .map(value => value.toString(16).padStart(2, '0'))
            .join('')}`;
        };
        const css = getComputedStyle(node);
        const result = Array.from({ length: 21 }, (_, step) => {
          const ground = color(
            `color-mix(in oklab, var(--bx-band-dark) ${100 - step * 5}%, var(--bx-band-dark-end))`,
          );
          return {
            fill: hex(ground, css.backgroundColor),
            expectedFill: hex(ground, color('var(--bx-on-band-dark-fill)')),
            text: hex(css.color),
            count: hex(getComputedStyle(count).color),
            border: hex(css.borderTopColor),
          };
        });
        probe.remove();
        return result;
      });
      for (const sample of samples) {
        expect(sample.fill).toBe(sample.expectedFill);
        expect(contrastRatio(sample.text, sample.fill)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(sample.count, sample.fill)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(sample.border, sample.fill)).toBeGreaterThanOrEqual(3);
      }
      await container.evaluate(node => node.remove());
    }
  }
});

test('the basics page renders every configured type role at its declared desktop and phone size', async ({
  page,
}) => {
  const tokenData = await styleguideTokens();
  await gotoHydrated(page, `/${FIRST_LOCALE}/styleguide/basics`);
  for (const role of tokenData.type) {
    const sample = page.locator(`bx-styleguide-type-scale .sample[data-style="${role.name}"]`);
    await expect(sample).toHaveCount(2);
    const sizes = await sample.evaluateAll(nodes =>
      nodes.map(node => (node as HTMLElement).style.fontSize),
    );
    expect(sizes).toEqual([role.size, role.mobileSize]);
  }
});

// The smoke tests of the style guide (#391, #421). What it shows is guarded by the component screenshots of
// e2e/visual/components.spec.ts (make e2e-visual). English covers every page; two pages smoke-test each other locale.
// Sections and sidebar links stay connected, and former one-page addresses lead to the page of their section.
const LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];
// the overview and the page of each layer and component group (STYLEGUIDE_PAGES)
const PAGES = [
  '',
  '/principles',
  '/basics',
  '/components',
  '/components/actions',
  '/components/navigation',
  '/components/feedback',
  '/components/overlays',
  '/components/media',
  '/components/data',
  '/content-formatting',
  '/components/cms',
  '/forms',
  '/templates',
  '/features',
  '/build-outs',
  '/email',
  '/applications',
];

// English covers every route; other locales cover the overview and the reusable component demo.
// Key parity, non-empty translations and placeholders are checked by styleguide-texts.spec.ts.
for (const locale of LOCALES) {
  for (const path of locale === 'en' ? PAGES : ['', '/components']) {
    test(`/${locale}/styleguide${path} is server-rendered, noindex and complete`, {
      tag: '@starter-demo',
    }, async ({ page, request }) => {
      test.setTimeout(120_000);
      // Inspect the server HTML without loading assets or running hydration on the shared CI runner.
      const response = await request.get(`/${locale}/styleguide${path}`, { timeout: 90_000 });

      expect({ path, status: response.status() }).toEqual({ path, status: 200 });

      const html = await response.text();

      expect(html).toContain('ng-server-context="ssr"');
      expect(html).toContain(`<html lang="${locale}"`);
      expect(html).toMatch(/<meta name="robots" content="noindex">/);
      const rendered = await page.evaluate(source => {
        // DOMParser keeps scripts inert: these assertions describe SSR, before any client changes.
        const document = new DOMParser().parseFromString(source, 'text/html');
        const toc = document.querySelector('bx-styleguide-toc nav');

        return {
          pickers: document.querySelectorAll('bx-media-picker-demo').length,
          anchors: Array.from(
            document.querySelectorAll('bx-styleguide-section > section[data-visual]'),
            node => node.id,
          ),
          targets: Array.from(toc?.querySelectorAll('.sections a') ?? [], link =>
            link.getAttribute('href'),
          ),
          pages: toc?.querySelectorAll('a.page').length ?? 0,
          currentPages: Array.from(
            toc?.querySelectorAll('a.page[aria-current="page"]') ?? [],
            link => link.getAttribute('href'),
          ),
        };
      }, html);
      // The picker is a reusable component demo; it has no section or TOC entry of its own.
      expect(rendered.pickers).toBe(path === '/components' ? 1 : 0);

      // every sidebar link of a section leads to a section of this page, and every section has its link
      expect(rendered.targets).toEqual(
        rendered.anchors.map(id => `/${locale}/styleguide${path}#${id}`),
      );
      if (path === '/components/data') {
        expect(rendered.anchors.slice(0, 3)).toEqual([
          'display',
          'display-post-cards',
          'display-table',
        ]);
      }
      // and the sidebar links every page of the style guide, the current one marked
      expect(rendered.pages).toBe(PAGES.length);
      expect(rendered.currentPages).toEqual([`/${locale}/styleguide${path}`]);
    });
  }
}

test('the style guide hydrates without errors', { tag: '@starter-demo' }, async ({ page }) => {
  await gotoHydrated(page, '/en/styleguide');
  await expect(page.locator('bx-styleguide-layout .intro h1')).toHaveText('Style guide');
});

test('lazy blocks claim their server DOM without hydration warnings', {
  tag: '@starter-demo',
}, async ({ page }) => {
  const messages: string[] = [];
  page.on('console', message => {
    if (
      ['warning', 'error'].includes(message.type()) &&
      /NG050[0-3]|hydration/i.test(message.text())
    ) {
      messages.push(message.text());
    }
  });
  // Hold executable scripts, not the HTML: keep actual server nodes alive as ElementHandles before bootstrap.
  let release: () => void = () => undefined;
  const scripts = new Promise<void>(resolve => {
    release = resolve;
  });
  await page.route('**/*', async route => {
    if (route.request().resourceType() === 'script' && !isEarlyFormBootstrap(route.request().url()))
      await scripts;
    await route.fallback();
  });

  try {
    await page.goto('/en/styleguide/components/cms', { waitUntil: 'commit' });
    const demo = page.locator('bx-demo-block').first();
    await expect(demo).toBeVisible();
    await expect(demo).toHaveAttribute('ngh', /.+/);
    const serverNode = await demo.elementHandle();

    expect(serverNode).not.toBeNull();
    release();
    await page.waitForLoadState('load');
    // Angular removes ngh when it claims a component. A retained handle proves identity, unlike outerHTML.
    await expect(demo).not.toHaveAttribute('ngh');
    expect(
      await serverNode?.evaluate(
        node => node.isConnected && node === document.querySelector('bx-demo-block'),
      ),
    ).toBe(true);
    await expect(demo).toBeVisible();
    expect(messages).toEqual([]);
    await serverNode?.dispose();
  } finally {
    release();
  }
});

test('an address of the former one-page style guide leads to the page of its section', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await gotoHydrated(page, '/de/styleguide#forms-choices');
  await expect(page).toHaveURL(/\/de\/styleguide\/forms#forms-choices$/);
  await expect(page.locator('#forms-choices')).toBeInViewport();

  await gotoHydrated(page, '/en/styleguide#shells-admin');
  await expect(page).toHaveURL(/\/en\/styleguide\/templates#admin-layout$/);
});

test('a page of the sidebar opens at its top, and Back returns to the page before', {
  tag: '@starter-demo',
}, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoHydrated(page, '/en/styleguide/basics#basics-layers');
  await page.locator('bx-styleguide-toc a.page', { hasText: 'Templates' }).click();
  await expect(page).toHaveURL(/\/en\/styleguide\/templates$/);
  await expect(page.locator('bx-styleguide-layout .intro h1')).toHaveText('Templates');
  await expect(page.locator('bx-styleguide-layout .intro h1')).toBeInViewport();
  await page.goBack();
  await expect(page).toHaveURL(/\/en\/styleguide\/basics#basics-layers$/);
  // Popstate changes the URL before the guarded Angular navigation finishes. Wait for its visible result before
  // afterEach drains request handlers, otherwise it can race the navigation's authenticated /api/me request.
  await expect(page.locator('bx-styleguide-layout .intro h1')).toHaveText('Basics');
  await expect(page.locator('#basics-layers')).toBeInViewport();
});

// Representative actions, form fields and live regions in both schemes, plus one phone contents-panel scan.
for (const scheme of ['light', 'dark'] as const) {
  test(`projected dates use the dark page head's on-colour in ${scheme}`, {
    tag: '@starter-demo',
  }, async ({ page }) => {
    await gotoHydrated(page, '/en/styleguide/components/data');
    await setScheme(page, scheme);
    const head = page.getByTestId('compact-head-img');
    const date = head.locator('time');
    await expect(date).toBeVisible();
    const expected = await head.evaluate(node => {
      const sample = document.createElement('span');
      sample.style.color = 'var(--bx-on-band-dark-variant)';
      node.append(sample);
      const colour = getComputedStyle(sample).color;
      sample.remove();
      return colour;
    });
    await expect(date).toHaveCSS('color', expected);
  });

  for (const path of ['/components/actions', '/forms', '/components/feedback', '/build-outs']) {
    test(`/en/styleguide${path} has no axe violations at 1440 px in the ${scheme} scheme`, {
      tag: '@starter-demo',
    }, async ({ page }) => {
      test.setTimeout(AXE_TEST_TIMEOUT_MS);
      await page.setViewportSize({ width: 1440, height: 900 });
      await gotoHydrated(page, `/en/styleguide${path}`);
      await setScheme(page, scheme);
      await expectNoAxeViolations(page, `/en/styleguide${path}, ${scheme} (1440 px)`);
    });
  }
}

const scheme = 'light';
test(`the style guide has no axe violations at 390 px with the contents open in the ${scheme} scheme`, {
  tag: '@starter-demo',
}, async ({ page }) => {
  test.setTimeout(AXE_TEST_TIMEOUT_MS);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: scheme });
  await gotoHydrated(page, '/en/styleguide/basics');
  await expect(page.locator('html')).toHaveAttribute('data-scheme', scheme);
  await page.getByRole('button', { name: 'Contents' }).click();
  await expect(page.locator('#styleguide-toc-panel')).toBeVisible();
  await expectNoAxeViolations(
    page,
    `/en/styleguide/basics with the contents open, ${scheme} (390 px)`,
  );
});
