import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslocoScope } from '@jsverse/transloco';

import tokens from '../../../../../../design/tokens.json';
import { SITE_NAME } from '../../../templates/public-shell/site-name';
import { find } from '../../../testing/dom';
import { itStarter } from '../../../testing/starter-themes';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_DATA } from '../styleguide-data';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { FAVICON_SIZES, StyleguideBrand } from './styleguide-brand';

@Component({
  imports: [StyleguideBrand],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-brand />',
})
class Host {}

interface Rendered {
  root: HTMLElement;
  update: () => Promise<void>;
}

async function renderPage(lang: 'en' | 'de' = 'en', choice?: 'light' | 'dark'): Promise<Rendered> {
  if (choice !== undefined) {
    document.cookie = `bx_scheme=${choice}; Path=/`;
  }

  TestBed.configureTestingModule({
    providers: [provideCoreTexts(), { provide: SITE_NAME, useValue: 'Acme Studio' }],
  });
  await useLanguage(lang);
  const fixture: ComponentFixture<Host> = TestBed.createComponent(Host);
  const update = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  await update();
  await update();

  return { root: fixture.nativeElement as HTMLElement, update };
}

const render = async (lang: 'en' | 'de' = 'en'): Promise<HTMLElement> =>
  (await renderPage(lang)).root;

afterEach(() => {
  document.cookie = 'bx_scheme=; Path=/; Max-Age=0';
  document.documentElement.removeAttribute('data-scheme');
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('style');
});

describe('StyleguideBrand', () => {
  it('is one section with a heading, a "When to use" line and the code', async () => {
    const root = await render();
    const section = find(root, 'bx-styleguide-section > section#brand');
    expect(section.querySelector('h2')?.textContent?.trim()).toBe('Brand');
    expect(section.querySelector('.when')?.textContent?.trim().length).toBeGreaterThan(20);
    expect(section.querySelector('details pre code')?.textContent).toContain('<bx-logo />');
  });

  it('shows the logo on a light and on a dark surface, each an image named after the site', async () => {
    const root = await render();

    for (const surface of ['light', 'dark']) {
      const svg = find(root, `.surface.${surface} bx-logo svg`);

      expect({
        surface,
        role: svg.getAttribute('role'),
        name: svg.getAttribute('aria-label'),
      }).toEqual({
        surface,
        role: 'img',
        name: 'Acme Studio',
      });
    }
  });

  it('leaves the logo to the brand tokens: no own colour variables on the samples or the cells (R-21-54)', () => {
    const scss = readFileSync(join(__dirname, 'styleguide-brand.scss'), 'utf8');

    expect(scss).not.toMatch(/--bx-logo|logo-primary|logo-secondary/);
    expect(scss).not.toMatch(/--bx-brand/);
    // the colours are those of design/tokens.json, whatever brand a build-out gives it (issue 1021)
    expect(STYLEGUIDE_DATA.brand['orange']).toBe(tokens.color.brand.orange);
    expect(STYLEGUIDE_DATA.brand['blue']).toBe(tokens.color.brand.blue);
  });

  itStarter(
    'shows the logo in all four themes and both schemes, each cell in its own theme and with no logo colour',
    async () => {
      const root = await render();
      const cells = Array.from(root.querySelectorAll('.themes figure.theme'));

      expect(
        cells.map(cell => [cell.getAttribute('data-theme'), cell.getAttribute('data-scheme')]),
      ).toEqual(
        ['light', 'dark'].flatMap(scheme =>
          ['basic', 'indigo', 'terracotta', 'sunset'].map(theme => [theme, scheme]),
        ),
      );

      for (const cell of cells) {
        const preset = STYLEGUIDE_DATA.presets.find(
          item => item.id === cell.getAttribute('data-theme'),
        );
        const scheme = cell.getAttribute('data-scheme') as 'light' | 'dark';

        expect(find(cell, 'bx-logo svg').getAttribute('role')).toBe('img');
        expect((cell as HTMLElement).style.getPropertyValue('--bx-background')).toBe(
          preset?.schemes[scheme]['background']?.hex,
        );
        expect((cell as HTMLElement).style.cssText).not.toMatch(/logo|brand/);
        expect(find(cell, 'figcaption').textContent.trim()).toMatch(/^\w+, (Light|Dark)$/);
      }
    },
  );

  it('lists the two brand colours with swatch, name, hex and variable', async () => {
    const root = await render();
    const items = Array.from(root.querySelectorAll('.colors li')).map(item =>
      Array.from(item.querySelectorAll('.name, code')).map(part => part.textContent.trim()),
    );

    expect(STYLEGUIDE_DATA.brand).toEqual(tokens.color.brand);
    // the starter's translated names, unless the build-out names its slots in tokens.json (color.brandLabels)
    const labels = (tokens.color as { brandLabels?: Record<string, string> }).brandLabels;

    expect(items).toEqual([
      [labels?.['orange'] ?? 'Brand orange', tokens.color.brand.orange, '--bx-brand-orange'],
      [labels?.['blue'] ?? 'Brand blue', tokens.color.brand.blue, '--bx-brand-blue'],
    ]);
    expect(root.querySelectorAll('.colors .swatch')).toHaveLength(2);
  });

  it('names the slots with the labels of the build-out in every language (issue 1099)', async () => {
    const before = STYLEGUIDE_DATA.brandLabels;

    STYLEGUIDE_DATA.brandLabels = { orange: 'Brand light blue', blue: 'Brand deep blue' };

    try {
      const root = await render('de');

      expect(
        Array.from(root.querySelectorAll('.colors .name')).map(name => name.textContent.trim()),
      ).toEqual(['Brand light blue', 'Brand deep blue']);
    } finally {
      STYLEGUIDE_DATA.brandLabels = before;
    }
  });

  it('keeps the translated starter text for a slot without a label (issue 1099)', async () => {
    const before = STYLEGUIDE_DATA.brandLabels;

    STYLEGUIDE_DATA.brandLabels = { blue: 'Brand deep blue' };

    try {
      const root = await render();

      expect(
        Array.from(root.querySelectorAll('.colors .name')).map(name => name.textContent.trim()),
      ).toEqual(['Brand orange', 'Brand deep blue']);
    } finally {
      STYLEGUIDE_DATA.brandLabels = before;
    }
  });

  it('shows every favicon size as an image with width, height and a size label', async () => {
    const root = await render();
    const figures = Array.from(root.querySelectorAll('.favicons figure'));

    expect(FAVICON_SIZES).toEqual([16, 32, 48, 64, 180, 192, 512]);
    expect(
      figures.map(figure => {
        const img = find<HTMLImageElement>(figure, 'img');

        return [
          img.getAttribute('src'),
          img.getAttribute('width'),
          img.getAttribute('height'),
          find(figure, 'figcaption').textContent.trim(),
        ];
      }),
    ).toEqual(
      FAVICON_SIZES.map(size => [
        `/assets/brand/favicon/favicon-${size}.png`,
        String(size),
        String(size),
        `${size} x ${size} px`,
      ]),
    );
  });

  it('serves the banner as one picture without a stored choice: dark sources by prefers-color-scheme, light as the fallback', async () => {
    const root = await render();
    const picture = find(root, 'picture');
    const sources = Array.from(picture.querySelectorAll('source')).map(source => [
      source.getAttribute('media'),
      source.getAttribute('type'),
      source.getAttribute('srcset'),
    ]);
    const img = find<HTMLImageElement>(picture, 'img');

    expect(sources).toEqual([
      [
        '(prefers-color-scheme: dark)',
        'image/webp',
        '/assets/brand/banner/basic-banner-dark-mode.webp',
      ],
      [
        '(prefers-color-scheme: dark)',
        'image/jpeg',
        '/assets/brand/banner/basic-banner-dark-mode.jpg',
      ],
      [null, 'image/webp', '/assets/brand/banner/basic-banner-light-mode.webp'],
    ]);
    expect(img.getAttribute('src')).toBe('/assets/brand/banner/basic-banner-light-mode.jpg');
    expect(['width', 'height', 'loading', 'decoding'].map(name => img.getAttribute(name))).toEqual([
      '2400',
      '800',
      'lazy',
      'async',
    ]);
    expect(img.alt.length).toBeGreaterThan(10);
    expect(root.querySelector('.note')).toBeNull();
  });

  it.each(['light', 'dark'] as const)(
    'serves the %s banner directly when the cookie stores that choice, without media sources',
    async choice => {
      const { root } = await renderPage('en', choice);
      const sources = Array.from(root.querySelectorAll('picture source'));
      const img = find<HTMLImageElement>(root, 'picture img');

      expect(
        sources.map(source => [source.getAttribute('media'), source.getAttribute('srcset')]),
      ).toEqual([[null, `/assets/brand/banner/basic-banner-${choice}-mode.webp`]]);
      expect(img.getAttribute('src')).toBe(`/assets/brand/banner/basic-banner-${choice}-mode.jpg`);
      expect(
        ['width', 'height', 'loading', 'decoding'].map(name => img.getAttribute(name)),
      ).toEqual(['2400', '800', 'lazy', 'async']);
    },
  );

  it('follows the language', async () => {
    const root = await render('de');

    expect(find(root, 'section#brand h2').textContent.trim()).toBe('Marke');
    // the translated name, unless the build-out names its slots in tokens.json (issue 1126)
    expect(find(root, '.colors li').textContent).toContain(
      (tokens.color as { brandLabels?: Record<string, string> }).brandLabels?.['orange'] ??
        'Markenorange',
    );
  });
});
