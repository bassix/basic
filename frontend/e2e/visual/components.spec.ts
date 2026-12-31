import { type Locator, type Page, expect } from '@playwright/test';

import { alignedSection } from '../helpers/aligned-section';
import { pictureReady, waitForHydratedPicture } from '../helpers/browser';
import { STARTER_PRESENTATION } from '../helpers/site-values';
import { drainGuideRoutes, test } from '../helpers/styleguide';

test.afterEach(drainGuideRoutes);

for (const [name, content] of [
  ['text', 'First line<br>Second line'],
  ['table', '<table style="border: 1px solid"><tr><td>Cell</td></tr></table>'],
] as const) {
  test(`${name} screenshot ignores fractional height above the section`, async ({ page }) => {
    await page.setContent(`<!doctype html><body style="margin: 0; display: grid">
      <section style="margin-top: 5px; line-height: 19.5px">${content}</section>
    </body>`);
    const section = page.locator('section');
    const baseline = await (await alignedSection(section)).screenshot();

    // 100.984375 px leaves the section one step of the layout (1/64 px) above the whole pixel
    for (const height of ['100.4px', '100.984375px']) {
      await section.evaluate((node, value) => {
        document.querySelector('.spacer')?.remove();
        node.style.margin = '5px 0 0';
        const spacer = document.createElement('div');
        spacer.className = 'spacer';
        spacer.style.height = value;
        node.before(spacer);
      }, height);
      const top = await section.evaluate(node => node.getBoundingClientRect().top + window.scrollY);
      expect(Number.isInteger(top), height).toBe(false);
      const shifted = await (await alignedSection(section)).screenshot();
      expect(shifted.equals(baseline), height).toBe(true);
    }
  });
}

// Component screenshots of the style guide (#391): one reference image per section and theme, taken at a fixed viewport
// (playwright.config.ts, project `visual`) in the pinned container of bin/e2e-visual.sh, never with a local browser.
// The sections are the `[data-visual]` elements of each page of /en/styleguide (issue #421: one page per layer and
// component group); the first test of a page fails when its list and the page differ, so a new section cannot go
// without a reference. The file name of a reference is the id of its section, whatever page shows it.
const PAGES: Readonly<Record<string, readonly string[]>> = {
  principles: ['principles', 'principles-checklist'],
  basics: [
    'basics-color-roles',
    'basics-color-palettes',
    'themes',
    'brand',
    'basics-type-scale',
    'basics-typography',
    'basics-lists',
    'basics-spacing',
    'basics-radius',
    'basics-elevation',
    'basics-texture-glass',
    'basics-focus-ring',
    'basics-motion',
    'basics-breakpoints',
    'actions-icons',
    'basics-layers',
    'basics-quotes',
  ],
  components: ['components-library', 'basics-own-component'],
  'components/actions': ['actions-drag-handle', 'actions', 'actions-links', 'actions-bar'],
  'components/navigation': [
    'navigation',
    'navigation-breadcrumbs',
    'navigation-pagination',
    'navigation-tabs',
    'navigation-accordion',
    'navigation-language',
    'navigation-header-menus',
    'navigation-skip',
    'navigation-breadcrumbs-muted',
  ],
  'components/feedback': [
    'feedback',
    'feedback-loading',
    'feedback-states',
    'overlays-toast',
    'feedback-snackbar',
  ],
  'components/overlays': [
    'overlays-cookie-notice',
    'overlays',
    'overlays-dialog-form',
    'overlays-drawer',
    'overlays-lightbox',
    'overlays-tooltip',
    'navigation-menu',
  ],
  'components/data': [
    'display',
    'display-post-cards',
    'display-table',
    'display-status',
    'display-format',
    'display-trend',
    'display-rank',
    'rich-text',
    'content-page',
    'content-page-cards-compact',
    'contact',
    'content-page-compact',
  ],
  'content-formatting': [
    'content-formatting',
    'content-formatting-headings',
    'content-formatting-paragraphs',
    'content-formatting-emphasis',
    'content-formatting-links',
    'content-formatting-image',
    'content-formatting-unordered',
    'content-formatting-ordered',
    'content-formatting-tasks',
    'content-formatting-quote',
    'content-formatting-code',
    'content-formatting-table',
    'content-formatting-rule',
    'content-formatting-escaping',
  ],
  'components/cms': [
    'blocks',
    'blocks-image',
    'blocks-gallery',
    'blocks-textImage',
    'blocks-quote',
    'blocks-cta',
    'blocks-embed',
    'blocks-x-demo',
    'blocks-width',
  ],
  forms: [
    'forms',
    'forms-choices',
    'forms-search',
    'forms-contact',
    'forms-sign-in',
    'forms-operator',
    'forms-upload',
    'forms-radio-layout',
  ],
  templates: [
    'templates-frame',
    'site-header',
    'site-footer',
    'site-contact-card',
    'templates',
    'templates-content',
    'templates-tiles',
    'account-layout',
    'admin-layout',
    'admin-sidebarEntry',
    'admin-forbidden',
    'shells-auth',
    'site-header-phone',
    'site-footer-options',
    'site-header-compact-phone',
    'admin-palette',
    ...(STARTER_PRESENTATION ? ['starter-topics', 'starter-pictures'] : []),
  ],
  email: ['shells-email'],
  features: [
    'features',
    'comment',
    'comments',
    'campaign-recipients',
    'publish-dialog',
    'media-uploads',
    'page-content-section',
    'content-picker',
    'admin-save-recovery',
    'account-profile',
    'customer-address',
    'admin-tableHeader',
    'admin-formRow',
    'admin-states',
    'admin-profiles',
    'admin-blocked',
    'admin-hint',
    'admin-media-detail',
    'admin-visibility-period',
    'features-newsletter',
    'block-examples',
    'page-list',
    'contents-workspace',
  ],
};

const THEMES = ['light', 'dark'] as const;

/**
 * Text must fill its block and then wrap, never run out of it (decision 1355). Lists every element of a section whose
 * content is wider or taller than its box (scrollWidth > clientWidth or scrollHeight > clientHeight), unless it is an intentional ellipsis. A scroll
 * region is no excuse (the capture would cut it), and an identifier must not break mid-word.
 */
async function overflowing(section: Locator): Promise<string[]> {
  return section.evaluate(root => {
    const found: string[] = [];
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (!(element instanceof HTMLElement)) continue;
      // the closed "Code" disclosure is not part of the capture
      if (element.closest('details:not([open])') !== null && element.closest('summary') === null)
        continue;
      const style = getComputedStyle(element);
      const wide = element.scrollWidth > element.clientWidth + 1 && element.clientWidth > 1;
      // Height only counts where the box clips or scrolls (a cut-off row); visible overflow shows its text, and a line
      // box a few pixels tighter than its glyphs is not clipping.
      const tall =
        style.overflowY !== 'visible' &&
        element.scrollHeight > element.clientHeight + 1 &&
        element.clientHeight > 1;
      if (!wide && !tall) continue;
      if (style.display === 'inline' || style.display === 'contents') continue;
      // a scroll region does not excuse it: the capture must show the whole content (code blocks wrap)
      // components that clip their own decoration (spinner ring, tooltip bubble, Material notch) are not text blocks
      const decoration =
        ['bx-spinner', 'bx-tooltip'].includes(element.tagName.toLowerCase()) ||
        element.className.includes('mdc-');
      if (decoration || style.textOverflow === 'ellipsis') continue;
      found.push(
        `${element.tagName.toLowerCase()}.${element.className} "${(element.textContent ?? '').trim().slice(0, 40)}" ${element.scrollWidth}x${element.scrollHeight} > ${element.clientWidth}x${element.clientHeight}`,
      );
    }
    // an identifier (one word, no hyphen or dot to break at) that is broken across lines is cut mid-word
    for (const element of root.querySelectorAll('code, td, th, dt')) {
      const text = (element.textContent ?? '').trim();
      if (
        !/^[\w:/]{5,}$/.test(text) ||
        [...element.childNodes].some(node => node.nodeType !== Node.TEXT_NODE)
      )
        continue;
      const range = document.createRange();
      range.selectNodeContents(element);
      const lines = new Set([...range.getClientRects()].map(rect => Math.round(rect.top / 4)));
      if (lines.size > 1) found.push(`${element.tagName.toLowerCase()} "${text}" breaks mid-word`);
    }
    return found;
  });
}

/** Opens a page of the style guide in a scheme and returns once it is hydrated and the fonts are loaded. */
async function open(
  page: Page,
  scheme: (typeof THEMES)[number],
  path: string,
  locale = 'en',
): Promise<void> {
  if (path === 'email') await stubMailPreviews(page);
  await page.context().addCookies([
    { name: 'bx_theme', value: 'basic', url: 'http://localhost' },
    { name: 'bx_scheme', value: scheme, url: 'http://localhost' },
  ]);
  await page.goto(`/${locale}/styleguide/${path}`);
  await expect(page.locator('html')).toHaveAttribute('data-scheme', scheme);
  await waitForHydratedPicture(page);
  await page.evaluate(() => document.fonts.ready);
  // The page header and the table of contents stick to the viewport; they must not cover a section in the capture.
  await page.getByRole('banner').evaluate(header => {
    header.style.setProperty('position', 'static', 'important');
  });
  await page.addStyleTag({
    content: `
      bx-styleguide-toc, bx-styleguide-toc * { position: static !important; }
      /* the page texture (grain, glows, dot grid) is noise that compresses badly; the design guards tokens, not noise */
      body::before { display: none !important; }
      *, *::before, *::after { scroll-behavior: auto !important; }
    `,
  });
}

/**
 * The visual suite has no backend, so the e-mail layout example would show its error state. This fixture stands in for
 * the Twig render (a fixed layout with header, heading, text and button); the real render is captured by
 * native/admin.spec.ts A12.
 */
async function stubMailPreviews(page: Page): Promise<void> {
  const html = `<!doctype html><html><head><style>@media (prefers-color-scheme: dark){body{background:#1c1b1f!important}.card{background:#2b2930!important}.card td{color:#f4f1ec!important}}</style></head><body style="margin:0;background:#f4f1ec;font-family:Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table role="presentation" class="card" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;border-radius:8px">
<tr><td style="padding:24px;font-size:20px;font-weight:bold;color:#1c1b1f">basic</td></tr>
<tr><td style="padding:0 24px 8px;font-size:18px;font-weight:bold;color:#1c1b1f">You are invited</td></tr>
<tr><td style="padding:0 24px 16px;font-size:15px;line-height:22px;color:#49454f">Sample text of the base layout with a button below.</td></tr>
<tr><td style="padding:0 24px 24px"><a href="#" style="display:inline-block;background:#9a4600;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none">Accept invitation</a></td></tr>
</table></td></tr></table></body></html>`;
  await page.route('**/api/site', route =>
    route.fulfill({
      json: {
        home: {
          starter: true,
          paths: {},
          modules: [
            { id: 'website', state: 'on' },
            { id: 'customers', state: 'off' },
            { id: 'comments', state: 'unavailable' },
          ],
        },
        siteName: 'basic',
        defaultLocale: 'en',
        locales: ['en', 'de', 'fr', 'es', 'it', 'nl', 'pl'],
        theme: {
          seeds: { primary: null, secondary: null, tertiary: null },
          fontPreset: null,
        },
        legal: { templateNotice: false },
      },
    }),
  );
  await page.route('**/api/admin/mail-previews', route =>
    route.fulfill({
      json: {
        templates: ['invitation'],
        locales: ['en', 'de', 'fr', 'es', 'it', 'nl', 'pl'],
      },
    }),
  );
  await page.route('**/api/admin/mail-previews/*/*', route =>
    route.fulfill({
      json: { subject: 'You are invited', html, text: 'You are invited' },
    }),
  );
}

test('technical text preserves intrinsic widths and inline code wraps at 100% text', async ({
  page,
}) => {
  await open(page, 'light', 'basics');

  const broken = await page.locator('bx-public-layout').evaluate(layout => {
    const fixture = document.createElement('div');
    layout.append(fixture);
    try {
      const failures: string[] = [];
      for (const display of ['flex', 'grid']) {
        for (const tag of ['pre', 'kbd', 'td', 'th']) {
          const cell = document.createElement('div');
          cell.style.display = display;
          cell.style.width = 'min-content';
          const text = document.createElement(tag);
          text.textContent = 'background';
          if (tag === 'td' || tag === 'th') {
            const table = document.createElement('table');
            table.insertRow().append(text);
            cell.append(table);
          } else {
            cell.append(text);
          }
          fixture.replaceChildren(cell);
          const range = document.createRange();
          range.selectNodeContents(text);
          const lines = new Set([...range.getClientRects()].map(rect => Math.round(rect.top / 4)));
          if (lines.size !== 1 || cell.scrollWidth > cell.clientWidth + 1) {
            failures.push(`${display} ${tag} lost its intrinsic word width`);
          }
        }
        // Inline code deliberately wraps anywhere, including when calculating min-content width.
        const cell = document.createElement('div');
        cell.style.display = display;
        cell.style.width = 'min-content';
        const paragraph = document.createElement('p');
        const code = document.createElement('code');
        code.textContent = 'background';
        paragraph.append(code);
        cell.append(paragraph);
        fixture.replaceChildren(cell);
        const range = document.createRange();
        range.selectNodeContents(code);
        const lines = new Set([...range.getClientRects()].map(rect => Math.round(rect.top / 4)));
        if (lines.size <= 1 || cell.scrollWidth > cell.clientWidth + 1) {
          failures.push(`${display} inline code did not wrap within its box`);
        }
      }
      return failures;
    } finally {
      fixture.remove();
    }
  });
  expect(broken).toEqual([]);

  await open(page, 'light', 'components/data');
  const reflow = await page
    .locator('bx-rich-text .table-scroll')
    .first()
    .evaluate(region => {
      const cell = region.querySelector('td');
      if (cell === null) throw new Error('The rich-text table fixture needs a data cell');
      const original = [...cell.childNodes];
      try {
        cell.textContent = 'background_'.repeat(100);
        region.scrollLeft = 100;
        return {
          tableScrolls: region.scrollWidth > region.clientWidth && region.scrollLeft > 0,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        };
      } finally {
        cell.replaceChildren(...original);
        region.scrollLeft = 0;
      }
    });
  expect(reflow.tableScrolls, 'wide tables scroll within their own box').toBe(true);
  expect(reflow.scrollWidth, 'technical text does not widen the page').toBe(reflow.innerWidth);
});

for (const [path, sections] of Object.entries(PAGES)) {
  test(`${path}: the list of sections is the list of the page`, async ({ page }) => {
    await open(page, 'light', path);

    const found = await page
      .locator('[data-visual]')
      .evaluateAll(nodes => nodes.map(node => node.getAttribute('data-visual')));

    expect(found).toEqual([...sections]);

    // The picker moved out of the Features section and sits between the two Components sections.
    await expect(page.locator('bx-media-picker-demo')).toHaveCount(path === 'components' ? 1 : 0);
    if (path === 'components') {
      await expect(
        page.locator('bx-styleguide-library + bx-media-picker-demo + bx-styleguide-guides'),
      ).toHaveCount(1);
    }
  });

  for (const scheme of THEMES) {
    test.describe(scheme, () => {
      for (const name of sections) {
        test(`${name}`, async ({ page }) => {
          await open(page, scheme, path);

          const section = page.locator(`[data-visual="${name}"]`);
          if (name === 'contents-workspace') {
            const bodies = section.locator('bx-content-editor-demo bx-content-body');
            await expect(bodies).toHaveCount(2);
            for (const body of await bodies.all()) {
              const spacing = await body.evaluate(element => {
                const action = element.previousElementSibling?.querySelector('button');
                if (!action) throw new Error('Contents preview action is missing');
                return {
                  belowAction:
                    element.getBoundingClientRect().top - action.getBoundingClientRect().bottom,
                  fieldGap: Number.parseFloat(getComputedStyle(element).rowGap),
                };
              });
              expect(spacing.fieldGap).toBeGreaterThan(0);
              expect(spacing.belowAction).toBeCloseTo(spacing.fieldGap, 0);
            }
          }
          if (name === 'rich-text') {
            await expect(section.locator('bx-rich-text .code-language')).toHaveText('TypeScript');
            await expect(
              section.locator('bx-rich-text pre > code .hljs-keyword').first(),
            ).toHaveText('function');
            await expect(section.locator('bx-rich-text pre [style]')).toHaveCount(0);
          }

          // images further down load lazily: scroll to the section, then wait for the images inside it
          await section.scrollIntoViewIfNeeded();
          await section.evaluate(node =>
            Promise.all(
              Array.from(node.querySelectorAll('img'), image =>
                image.decode().catch(() => undefined),
              ),
            ),
          );

          // the e-mail layout and the mail previews load into their frames only when the details element is open
          // This suite runs without a backend. Server mail content is captured by native/admin.spec.ts A12;
          // here the closed disclosures and token swatches remain part of the component reference.
          const previews = ['shells-email', 'mails-contact', 'mails-sign-in'].includes(name)
            ? []
            : await section.locator('details.preview').all();

          for (const details of previews) {
            await details.locator('summary').click();
            const iframe = details.locator('iframe');
            await expect(iframe).toBeVisible();
            await expect(iframe).toHaveAttribute('srcdoc', /<table\b/i);
            await iframe.evaluate(
              element =>
                new Promise<void>(resolve => {
                  element.addEventListener('load', () => resolve(), {
                    once: true,
                  });
                  element.setAttribute('srcdoc', element.getAttribute('srcdoc') ?? '');
                }),
            );
          }

          // a frame outside the viewport is not painted into the capture: a section with several frames (the mail
          // previews of a feature) that is taller than the viewport is taken in a viewport as tall as the section
          const box = await section.boundingBox();
          const viewport = page.viewportSize();

          if (
            (previews.length > 1 || name === 'shells-email') &&
            box !== null &&
            viewport !== null &&
            box.height > viewport.height
          ) {
            // the frames fit their mail after the first layout: take the section when its height has stopped changing
            let last = -1;
            await expect
              .poll(
                async () => {
                  const height = Math.ceil((await section.boundingBox())?.height ?? 0);
                  const stable = height === last;
                  last = height;
                  return stable;
                },
                { intervals: [400] },
              )
              .toBe(true);
            // the section starts below the page header: the viewport must reach its bottom edge, or the last part is not painted
            await page.evaluate(() => window.scrollTo(0, 0));
            const top = Math.ceil((await section.boundingBox())?.y ?? 0);
            await page.setViewportSize({
              width: viewport.width,
              height: top + last,
            });
            await section.scrollIntoViewIfNeeded();
          }

          expect(
            await overflowing(section),
            `${name} ${scheme}: text runs out of its block`,
          ).toEqual([]);
          await expect(await alignedSection(section)).toHaveScreenshot(`${name}-${scheme}.png`);
        });
      }
    });
  }
}

// The footer with the brand in the row (#1429): the style guide column is at most about 65rem wide, so the example frame is
// widened to 84rem for this capture (no viewport gets a style guide column of 72rem); the test asserts that the footer is at
// least 72rem wide before it captures. At the section captures the example shows the stacked brand.
for (const scheme of THEMES) {
  test(`${scheme} site-footer-brand-row`, async ({ page }) => {
    await open(page, scheme, 'templates');
    const example = page.locator('[data-testid="footer-options-brand-row"]');
    await example.scrollIntoViewIfNeeded();
    await example.evaluate(node => {
      node.style.width = '84rem';
      node.style.maxWidth = 'none';
      node.style.minHeight = '0';
    });
    const rem = await example
      .locator('.main')
      .evaluate(
        node =>
          node.clientWidth / Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
      );
    expect(rem, 'the footer is wide enough for the brand row').toBeGreaterThanOrEqual(72);
    expect(
      await overflowing(example),
      `site-footer-brand-row ${scheme}: text runs out of its block`,
    ).toEqual([]);
    await expect(await alignedSection(example)).toHaveScreenshot(
      `site-footer-brand-row-${scheme}.png`,
    );
  });
}

// The variants of the page header (#437, #442): the options switched live in the header section of the style guide; the
// section itself (site-header) shows the defaults. Each reference holds the chosen options, the desktop bar, the phone
// bar and, with a navigation, the open menu.
const HEADER_VARIANTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'site-header-center': { align: 'center' },
  'site-header-focused': { navigation: 'false', account: 'false' },
  'site-header-no-account': { account: 'false' },
  'site-header-wordmark': { logo: 'wordmark' },
  'site-header-mark': { logo: 'mark' },
};

for (const scheme of THEMES) {
  for (const [name, choices] of Object.entries(HEADER_VARIANTS)) {
    test(`${scheme} ${name}`, async ({ page }) => {
      await open(page, scheme, 'templates');

      for (const [option, value] of Object.entries(choices)) {
        await page.locator(`[data-testid="header-${option}"] input[value="${value}"]`).check();
      }

      const section = page.locator('[data-visual="site-header"]');

      await section.scrollIntoViewIfNeeded();
      // the pointer rests on the last radio button; moved away, it hovers no control of the examples
      await page.mouse.move(0, 0);
      await expect(await alignedSection(section)).toHaveScreenshot(`${name}-${scheme}.png`);
    });
  }
}

// The states of the example forms (#434): their sections show the empty forms; each other state is chosen with the
// state switch of its example and guarded on the example alone.
const FORM_STATES = ['filled', 'invalid', 'submitting', 'error'] as const;

for (const scheme of THEMES) {
  for (const form of ['contact', 'sign-in', 'operator']) {
    for (const state of FORM_STATES) {
      test(`${scheme} forms-${form}-${state}`, async ({ page }) => {
        await open(page, scheme, 'forms');
        await page
          .locator(`[data-testid="example-${form}-state"] [data-state="${state}"] button`)
          .click();

        const example = page.locator(`[data-testid="example-${form}"]`);

        await example.scrollIntoViewIfNeeded();
        // the pointer rests on the state button; moved away, it hovers no control of the example
        await page.mouse.move(0, 0);
        await expect(await alignedSection(example)).toHaveScreenshot(
          `forms-${form}-${state}-${scheme}.png`,
        );
      });
    }
  }
}

// The opened dialog and drawer (top layer, so not part of their section): their own layout is guarded here.
const OVERLAYS = [
  ['overlays-dialog-open', '[data-testid="standard-dialog"]', 'open-dialog'],
  ['overlays-dialog-form-open', '#overlays-dialog-form', 'open-dialog-form'],
  ['overlays-drawer-open', '#overlays-drawer', 'open-drawer'],
] as const;
const OVERLAYS_PAGE = 'components/overlays';
const LONG_DIALOG = '[data-testid="long-dialog"] dialog';

test('visual readiness requires hydration and a panel with layout', async ({ page }) => {
  await page.setContent(`<bx-public-layout><bx-skip-link><a jsaction>Skip</a></bx-skip-link>
    <main id="main">Content
      <dialog style="width: 300px"><div class="panel" style="width: 0">Text</div></dialog>
    </main></bx-public-layout>`);
  expect(await page.evaluate(pictureReady, null)).toBe(false);
  await page.locator('main').evaluate(main => main.setAttribute('hidden', ''));
  await page.locator('a').evaluate(link => link.removeAttribute('jsaction'));
  expect(await page.evaluate(pictureReady, null)).toBe(false);
  await page.locator('main').evaluate(main => main.removeAttribute('hidden'));
  expect(await page.evaluate(pictureReady, null)).toBe(true);
  expect(await page.evaluate(pictureReady, 'dialog')).toBe(false);

  await page.evaluate(() => document.querySelector('dialog')?.showModal());
  await expect(page.locator('dialog')).toBeVisible();
  expect(await page.evaluate(pictureReady, 'dialog')).toBe(false);
  await page.locator('.panel').evaluate(panel => {
    panel.style.width = 'auto';
  });
  expect(await page.evaluate(pictureReady, 'dialog')).toBe(true);
});

// The native open flag and outer visibility alone do not describe the panel inside the dialog.
async function openDialog(page: Page, trigger: string, selector: string): Promise<Locator> {
  await page.locator(`[data-testid="${trigger}"] button`).click();
  const dialog = page.locator(selector);
  await expect(dialog).toHaveJSProperty('open', true);
  await expect(dialog).toBeVisible();
  await waitForHydratedPicture(page, selector);
  return dialog;
}

for (const scheme of THEMES) {
  for (const [name, section, trigger] of OVERLAYS) {
    test(`${scheme} ${name}`, async ({ page }) => {
      await open(page, scheme, OVERLAYS_PAGE);
      const dialog = await openDialog(page, trigger, `${section} dialog`);

      await expect(await alignedSection(dialog)).toHaveScreenshot(`${name}-${scheme}.png`);
    });
  }
}

// The form dialog on a phone (#969): long labels, a validation message and three actions at 390 px.
for (const scheme of THEMES) {
  test(`${scheme} overlays-dialog-form-open-phone`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, scheme, OVERLAYS_PAGE);
    const dialog = await openDialog(page, 'open-dialog-form', '#overlays-dialog-form dialog');

    await expect(await alignedSection(dialog)).toHaveScreenshot(
      `overlays-dialog-form-open-phone-${scheme}.png`,
    );
  });
}

// Long translated title, an unbreakable folder name and a long body at 200% text (issue 1872).
for (const scheme of THEMES) {
  test(`${scheme} overlays-dialog-long-phone-200`, async ({ page }) => {
    // The compact layout is based on the dialog's effective rem width, not a phone viewport alone.
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await open(page, scheme, OVERLAYS_PAGE, 'de');
      const normal = await openDialog(page, 'open-dialog-long', LONG_DIALOG);
      const layout = await normal.evaluate(node => {
        const panel = node.querySelector('.panel');
        const header = node.querySelector('header');
        if (!panel || !header) throw new Error('Dialog layout missing');
        const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
        return {
          rem,
          widthInRem: node.clientWidth / rem,
          paddingInRem: Number.parseFloat(getComputedStyle(panel).paddingInlineStart) / rem,
          direction: getComputedStyle(header).flexDirection,
        };
      });
      expect(layout.rem).toBe(16);
      expect(layout.widthInRem).toBeGreaterThanOrEqual(16);
      expect(layout.paddingInRem).toBe(1.5);
      expect(layout.direction).toBe('row');
      await test.info().attach(`dialog-100pct-${width}`, {
        body: JSON.stringify(layout),
        contentType: 'application/json',
      });
      await page.keyboard.press('Escape');
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('html{font-size:200% !important}');
      document.adoptedStyleSheets = [sheet];
    });
    await open(page, scheme, OVERLAYS_PAGE, 'de');
    const dialog = await openDialog(page, 'open-dialog-long', LONG_DIALOG);
    await expect(dialog.locator('.scroll-region')).toHaveJSProperty('scrollTop', 0);
    await expect(dialog.locator('footer')).toBeInViewport({ ratio: 1 });
    await page.mouse.move(0, 0);
    await expect(await alignedSection(dialog)).toHaveScreenshot(
      `overlays-dialog-long-phone-200-${scheme}.png`,
    );

    // Real confirmation wording also fits: these assertions need no installed hyphenation dictionary.
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const sample = await dialog.evaluate((node, phoneWidth) => {
        const title = node.querySelector('h2');
        const header = node.querySelector('header');
        const close = header?.querySelector('button');
        const region = node.querySelector('.scroll-region');
        const first = node.querySelector('.body p');
        const action = [...node.querySelectorAll('footer button .text')].at(-1);
        if (!title || !header || !close || !region || !first || !action)
          throw new Error('Dialog sample missing');
        title.textContent =
          phoneWidth === 390
            ? '„In den Papierkorb legen“ für 3 ausgewählte Einträge ausführen?'
            : 'Ordner verschieben…';
        action.textContent = 'Verschieben';
        region.scrollTop = 0;
        const titleBox = title.getBoundingClientRect();
        const line = Number.parseFloat(getComputedStyle(title).lineHeight);
        const word = document.createRange();
        word.setStart(title.firstChild ?? title, 0);
        word.setEnd(title.firstChild ?? title, phoneWidth === 320 ? 6 : 2);
        const buttonWord = document.createRange();
        buttonWord.selectNodeContents(action);
        return {
          lines: Math.round(titleBox.height / line),
          fullWidth: Math.abs(titleBox.width - header.getBoundingClientRect().width) <= 1,
          closeAbove: close.getBoundingClientRect().bottom <= titleBox.top,
          firstBodyLineVisible:
            first.getBoundingClientRect().top +
              Number.parseFloat(getComputedStyle(first).lineHeight) <=
            region.getBoundingClientRect().bottom,
          firstWordLines: word.getClientRects().length,
          actionWordLines: buttonWord.getClientRects().length,
        };
      }, width);
      expect(sample.fullWidth).toBe(true);
      expect(sample.closeAbove).toBe(true);
      expect(sample.firstWordLines).toBe(1);
      expect(sample.actionWordLines).toBe(1);
      await test.info().attach(`dialog-200pct-${width}`, {
        body: JSON.stringify(sample),
        contentType: 'application/json',
      });
      if (width === 390) {
        expect(sample.lines).toBeLessThanOrEqual(6);
        expect(sample.firstBodyLineVisible).toBe(true);
      }
    }
  });
}

// The lightbox on a phone (issue 1420): the picture uses the full width, the arrows overlay its edges on a scrim and the
// link to the original sits under the caption.
for (const scheme of THEMES) {
  test(`${scheme} overlays-lightbox-open-phone`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, scheme, OVERLAYS_PAGE);
    const dialog = await openDialog(page, 'open-lightbox', '#overlays-lightbox dialog');

    await page.mouse.move(0, 0);
    await expect(await alignedSection(dialog)).toHaveScreenshot(
      `overlays-lightbox-open-phone-${scheme}.png`,
    );
  });
}

// The save snackbar (top layer of the overlay container, so not part of its section): centred at the bottom.
for (const scheme of THEMES) {
  test(`${scheme} feedback-snackbar-open`, async ({ page }) => {
    await open(page, scheme, 'components/feedback');
    await page.locator('[data-testid="show-snackbar"] button').click();

    const snackbar = page.locator('.bx-save-snackbar');

    await expect(snackbar).toBeVisible();
    // the enter animation has ended and the pointer rests elsewhere
    await expect(snackbar).toHaveCSS('opacity', '1');
    await page.mouse.move(0, 0);
    await expect(await alignedSection(snackbar)).toHaveScreenshot(
      `feedback-snackbar-open-${scheme}.png`,
    );
  });
}

// The closing band with a narrow claim column uses the viewport breakpoint lg, so its capture needs a container of at
// least lg: a wide viewport (the narrow capture in content-page-compact stays as the stacked case).
for (const scheme of THEMES) {
  test(`${scheme} content-page-compact-claim-wide`, async ({ page }) => {
    await page.setViewportSize({ width: 2560, height: 1200 });
    await open(page, scheme, 'components/data');
    const example = page.locator('[data-testid="closing-claim-example"]');

    await example.scrollIntoViewIfNeeded();
    const width = (await example.locator('.inner').boundingBox())?.width ?? 0;

    expect(width).toBeGreaterThanOrEqual(1024);
    const columns = {
      statement: (await example.locator('.statement').boundingBox())?.width ?? 0,
      claim: (await example.locator('.accent').boundingBox())?.width ?? 0,
    };

    expect(columns.claim).toBeLessThan(columns.statement);
    expect(await overflowing(example)).toEqual([]);
    await expect(await alignedSection(example)).toHaveScreenshot(
      `content-page-compact-claim-wide-${scheme}.png`,
    );
  });
}

test.describe('compact head and closing geometry', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`contains stacked pictures and balances long closing titles in ${scheme}`, async ({
      page,
    }) => {
      await open(page, scheme, 'components/data');
      const example = page.locator('#content-page-compact');
      for (const width of [390, 767, 768, 1023, 1024, 1440, 3840]) {
        await page.setViewportSize({ width, height: 900 });
        for (const placement of ['default', 'compact', 'beside']) {
          const head = example.locator(`[data-testid="compact-head-${placement}"]`);
          const picture = head.locator('bx-blog-teaser img');
          await picture.scrollIntoViewIfNeeded();
          await picture.evaluate((image: HTMLImageElement) => image.decode());
          const stacked = placement !== 'beside' || width < 768;
          const capped = stacked && placement !== 'default';
          const geometry = await picture.evaluate(node => {
            const css = getComputedStyle(node);
            const rootSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
            return {
              maxHeight: css.maxHeight,
              fit: css.objectFit,
              height: node.getBoundingClientRect().height,
              rootSize,
            };
          });
          expect(geometry.fit).toBe(capped ? 'contain' : stacked ? 'cover' : 'cover');
          if (capped) {
            expect(geometry.maxHeight).toBe(`${18 * geometry.rootSize}px`);
            expect(geometry.height).toBeLessThanOrEqual(18 * geometry.rootSize + 1);
          } else {
            expect(geometry.maxHeight).toBe('none');
          }
          await expect(head.locator('bx-breadcrumbs li')).toHaveCount(3);
          expect(
            await head
              .locator('bx-breadcrumbs')
              .evaluate(node => node.scrollWidth <= node.clientWidth),
          ).toBe(true);
        }
        const img = example.locator('[data-testid="compact-head-img"] img[hero]');
        await img.scrollIntoViewIfNeeded();
        await img.evaluate((image: HTMLImageElement) => image.decode());
        const plain = await img.evaluate(node => {
          const css = getComputedStyle(node);
          const rootSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
          return {
            fit: css.objectFit,
            height: node.getBoundingClientRect().height,
            rootSize,
          };
        });
        expect(plain.fit).toBe('contain');
        expect(plain.height).toBeLessThanOrEqual(18 * plain.rootSize + 1);
        const claimBand = example.locator('[data-testid="closing-claim-example"] bx-contact-cta');
        await claimBand.scrollIntoViewIfNeeded();
        const lead = await claimBand
          .locator('.statement p')
          .evaluate(node => getComputedStyle(node).fontSize);
        const regular = await example
          .locator('bx-contact-cta')
          .first()
          .locator('.statement p')
          .evaluate(node => getComputedStyle(node).fontSize);
        expect(Number.parseFloat(lead)).toBeLessThan(Number.parseFloat(regular));
        const columns = {
          statement: (await claimBand.locator('.statement').boundingBox())?.width ?? 0,
          claim: (await claimBand.locator('.accent').boundingBox())?.width ?? 0,
        };
        if (width >= 1024) {
          expect(columns.claim).toBeLessThan(columns.statement);
        } else {
          expect(columns.claim).toBeGreaterThan(0);
        }
        const cta = example.locator('bx-contact-cta').first();
        const title = cta.locator('h2');
        expect(await title.evaluate(node => getComputedStyle(node).textWrap)).toBe('balance');
        expect((await title.textContent())?.length).toBeGreaterThanOrEqual(80);
        expect(await cta.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
        for (const selector of ['.statement', '.accent']) {
          expect(
            await cta.locator(selector).evaluate(node => getComputedStyle(node).maxWidth),
          ).toBe('none');
        }
      }
    });
  }
});
