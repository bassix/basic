import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { TestBed } from '@angular/core/testing';
import { BRAND_CONFIG, THEMES, ThemeService } from '@basic/components';

import defaults from '../../../../../design/tokens.default.json';
import tokens from '../../../../../design/tokens.json';
import { SITE_NAME } from '../public-shell/site-name';

import { Logo } from './logo';

// jsdom applies no component stylesheet and resolves no var(), so the colours are checked at their source: the
// declarations of logo.scss, the generated tokens.css (the variables of every theme and scheme) and the brand SVG are
// read from disk. A small cascade resolves the custom properties of one theme and scheme the way the browser does.
const scss = readFileSync(join(__dirname, 'logo.scss'), 'utf8');
const tokensCss = readFileSync(
  join(__dirname, '..', '..', '..', 'project', 'basics-generated', 'tokens.css'),
  'utf8',
);
const brandSvg = readFileSync(
  join(
    __dirname,
    ...['..', '..', '..', '..', 'apps', 'public', 'public', 'assets', 'brand', 'header'],
    'basic-header.svg',
  ),
  'utf8',
);

const SCHEMES = ['light', 'dark'] as const;

/** The custom properties declared in the rule with exactly this selector of tokens.css (empty: no such rule). */
function declarations(selector: string): Record<string, string> {
  const start = tokensCss.indexOf(`\n${selector} {\n`);

  if (start === -1) {
    return {};
  }

  const body = tokensCss.slice(start, tokensCss.indexOf('\n}', start));

  return Object.fromEntries(
    [...body.matchAll(/^ {2}(--[\w-]+):\s*(.+);$/gm)].map(([, name = '', value = '']) => [
      name,
      value,
    ]),
  );
}

/** The custom properties that apply to <html> in one theme and scheme: :root, the theme, then the scheme rule. */
const cascade = (theme: string, scheme: string): Record<string, string> => ({
  ...declarations(':root'),
  ...declarations('@theme inline'),
  ...declarations(`html[data-theme="${theme}"]`),
  ...declarations(`html[data-theme="${theme}"][data-scheme="${scheme}"]`),
});

function resolve(value: string, vars: Record<string, string>): string {
  const match = /^var\((--[\w-]+)(?:,\s*(.+))?\)$/.exec(value.trim());

  if (match === null) {
    return value.trim();
  }

  return resolve(vars[match[1] ?? ''] ?? match[2] ?? '', vars);
}

/** The colour that `@apply <utility>` in logo.scss paints for the selector, in one theme and scheme. */
function painted(
  selector: string,
  property: 'fill' | 'stroke',
  theme: string,
  scheme: string,
): string {
  const utility = new RegExp(`\\${selector}\\s*{\\s*@apply ${property}-([\\w-]+);`).exec(scss)?.[1];

  return resolve(`var(--color-${utility})`, cascade(theme, scheme)).toLowerCase();
}

// the coloured elements of the brand SVG in document order: [fill, stroke]
const svgColours = [
  ...brandSvg.matchAll(
    /<(?:path|g)\b[^>]*?\sfill="(#[0-9A-Fa-f]{6})"(?:[^>]*?\sstroke="(#[0-9A-Fa-f]{6})")?/g,
  ),
].map(([, fill = '', stroke]) => [fill.toLowerCase(), stroke?.toLowerCase()]);

// The inline mark has the colours of the starter brand in its SVG; the page paints them with the brand tokens of
// design/tokens.json, which a build-out may change (issue 1021): the expected colour is the token that replaces the
// starter colour.
const recolour = (hex?: string): string | undefined => {
  const brand = tokens.color.brand;

  if (hex === defaults.color.brand.orange.toLowerCase()) {
    return brand.orange.toLowerCase();
  }

  return hex === defaults.color.brand.blue.toLowerCase() ? brand.blue.toLowerCase() : hex;
};

async function render(label?: string, variant?: string): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(Logo);

  if (label !== undefined) {
    fixture.componentRef.setInput('label', label);
  }

  if (variant !== undefined) {
    fixture.componentRef.setInput('variant', variant);
  }

  await fixture.whenStable();

  return fixture.nativeElement as HTMLElement;
}

function sizingStyle(root: HTMLElement): string {
  return root.getAttribute('style') ?? '';
}

describe('Logo', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [{ provide: SITE_NAME, useValue: 'Acme Studio' }],
    });
  });

  it('is an image named after the site, never the literal basic', async () => {
    const svg = (await render()).querySelector('svg');

    expect(svg?.getAttribute('role')).toBe('img');
    expect(svg?.getAttribute('aria-label')).toBe('Acme Studio');
    expect(svg?.querySelector('title')).toBeNull();
  });

  it('takes another accessible name from the label input', async () => {
    const svg = (await render('Ada Studio')).querySelector('svg');

    expect(svg?.getAttribute('aria-label')).toBe('Ada Studio');
  });

  it('keeps the artwork of basic-header.svg: view box, size, chain mark and five letters', async () => {
    const svg = (await render()).querySelector('svg');

    expect(svg?.getAttribute('viewBox')).toBe('118 336 1300 306');
    expect(svg?.getAttribute('width')).toBe('1300');
    expect(svg?.getAttribute('height')).toBe('306');
    expect(svg?.querySelectorAll('g > path')).toHaveLength(8);
  });

  it.each([
    ['wordmark', '540 336 878 306', '878', 5],
    ['mark', '118 336 403 306', '403', 3],
  ])(
    'shows the %s of the brand set: its part of the same artwork at the same height',
    async (variant, viewBox, width, paths) => {
      const root = await render(undefined, variant);
      const svg = root.querySelector('svg');

      expect(root.getAttribute('data-variant')).toBe(variant);
      expect(svg?.getAttribute('viewBox')).toBe(viewBox);
      expect(svg?.getAttribute('width')).toBe(width);
      expect(svg?.getAttribute('height')).toBe('306');
      expect(sizingStyle(root)).toContain(`--bx-logo-ratio: ${width} / 306;`);
      expect(svg?.querySelectorAll('g > path')).toHaveLength(paths);
      expect(svg?.getAttribute('aria-label')).toBe('Acme Studio');
    },
  );

  it('reserves space on the host and updates both ratios when the artwork changes', async () => {
    const fixture = TestBed.createComponent(Logo);
    fixture.componentRef.setInput('fit', 'height');
    fixture.componentRef.setInput('compact', 'mark');
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(document.head.querySelectorAll('style[id^="bx-logo-"]')).toHaveLength(0);
    expect(sizingStyle(root)).toContain('--bx-logo-ratio: 1300 / 306;');
    expect(sizingStyle(root)).toContain('--bx-logo-compact-ratio: 403 / 306;');

    fixture.componentRef.setInput('override', { light: 'logo.svg', width: 800, height: 200 });
    await fixture.whenStable();

    expect(sizingStyle(root)).toContain('--bx-logo-ratio: 800 / 200;');
    expect(sizingStyle(root)).toContain('--bx-logo-compact-ratio: 800 / 200;');
  });

  it('gives every instance its own mask ids and points its masks at them', async () => {
    const roots = [await render(), await render()];
    const ids = roots.map(root =>
      Array.from(root.querySelectorAll('mask')).map(mask => mask.getAttribute('id')),
    );

    const [firstIds, secondIds] = ids;
    if (!firstIds || !secondIds) throw new Error('The mask ids of both instances are missing.');

    expect(firstIds).toHaveLength(2);
    expect(new Set([...firstIds, ...secondIds]).size).toBe(4);

    roots.forEach((root, index) => {
      const own = ids[index];
      if (!own) throw new Error(`The mask ids of instance ${index} are missing.`);

      const used = Array.from(root.querySelectorAll('[mask]')).map(path =>
        path.getAttribute('mask'),
      );

      expect(used).toEqual(own.map(id => `url(#${id})`));
    });
  });

  it('keeps no colour in the markup and no theme variable in the styles: the brand tokens paint it', async () => {
    const root = await render();

    expect(
      root.querySelectorAll('[fill="#FF7900"], [fill="#0088CC"], [stroke="#0088CC"]'),
    ).toHaveLength(0);
    expect(root.querySelectorAll('.primary, .secondary')).toHaveLength(4);
    expect(scss).toMatch(/\.primary\s*{\s*@apply fill-brand-orange;/);
    expect(scss).toMatch(/\.secondary\s*{\s*@apply fill-brand-blue;/);
    expect(scss).toMatch(/\.edge\s*{\s*@apply stroke-brand-blue;/);
    expect(scss).not.toMatch(/--/);
    expect(scss).not.toMatch(/logo-(primary|secondary)/);
    // the one logo token is the height in the page header (issue 425); no colour of the logo is a token
    expect(tokensCss.replace(/--(bx-layout-logo-height|spacing-logo)\b/g, '')).not.toMatch(/logo/);
  });

  it('is the brand SVG: orange rings and wordmark, blue ring and outline', () => {
    expect(svgColours).toEqual([
      ['#0088cc', undefined],
      ['#ff7900', '#0088cc'],
      ['#0088cc', undefined],
      ['#ff7900', '#0088cc'],
    ]);
  });

  it.each(THEMES.flatMap(theme => SCHEMES.map(scheme => [theme, scheme] as const)))(
    'paints fill and stroke exactly like the brand SVG in the %s theme, %s scheme',
    async (theme, scheme) => {
      const root = await render();
      const rendered = Array.from(root.querySelectorAll('.primary, .secondary')).map(element => [
        painted(
          element.classList.contains('primary') ? '.primary' : '.secondary',
          'fill',
          theme,
          scheme,
        ),
        element.classList.contains('edge') ? painted('.edge', 'stroke', theme, scheme) : undefined,
      ]);

      expect(
        Object.keys(declarations(`html[data-theme="${theme}"][data-scheme="${scheme}"]`)),
      ).toContain('--bx-primary');
      expect(rendered).toEqual(
        svgColours.map(([fill, stroke]) => [recolour(fill), recolour(stroke)]),
      );
      expect(cascade(theme, scheme)['--bx-brand-orange']?.toLowerCase()).toBe(
        tokens.color.brand.orange.toLowerCase(),
      );
      expect(cascade(theme, scheme)['--bx-brand-blue']?.toLowerCase()).toBe(
        tokens.color.brand.blue.toLowerCase(),
      );
    },
  );
});

describe('Logo of a build-out (libs/project/brand/brand.json)', () => {
  const logo = {
    full: { light: 'header/logo.svg', dark: 'header/logo-dark.svg', width: 600, height: 140 },
    mark: { light: 'header/mark.svg', width: 140, height: 140 },
  };

  function setup(variant?: string): HTMLElement {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: BRAND_CONFIG, useValue: { logo, icons: {} } },
        { provide: SITE_NAME, useValue: 'Acme Studio' },
      ],
    });

    const fixture = TestBed.createComponent(Logo);

    if (variant !== undefined) {
      fixture.componentRef.setInput('variant', variant);
    }

    fixture.detectChanges();

    return fixture.nativeElement as HTMLElement;
  }

  it('shows the image instead of the inline mark, with its size and the label as alt text', () => {
    const root = setup();
    const img = root.querySelector('img');

    expect(root.querySelector('svg')).toBeNull();
    expect(sizingStyle(root)).toContain('--bx-logo-ratio: 600 / 140;');
    expect(img?.getAttribute('src')).toBe('assets/brand/header/logo.svg');
    expect([
      img?.getAttribute('width'),
      img?.getAttribute('height'),
      img?.getAttribute('alt'),
    ]).toEqual(['600', '140', 'Acme Studio']);
  });

  it('follows the system setting with a dark source, and a chosen scheme picks the file directly', () => {
    const system = setup();

    expect(system.querySelector('source')?.getAttribute('media')).toBe(
      '(prefers-color-scheme: dark)',
    );
    expect(system.querySelector('source')?.getAttribute('srcset')).toBe(
      'assets/brand/header/logo-dark.svg',
    );
    expect([
      system.querySelector('source')?.getAttribute('width'),
      system.querySelector('source')?.getAttribute('height'),
    ]).toEqual(['600', '140']);

    TestBed.inject(ThemeService).chooseScheme('dark');

    const chosen = TestBed.createComponent(Logo);

    chosen.detectChanges();

    const element = chosen.nativeElement as HTMLElement;

    expect(element.querySelector('source')).toBeNull();
    expect(element.querySelector('img')?.getAttribute('src')).toBe(
      'assets/brand/header/logo-dark.svg',
    );
    TestBed.inject(ThemeService).chooseScheme('system');
  });

  it('uses the variant when the brand has it and the full logo when it has not', () => {
    expect(setup('mark').querySelector('img')?.getAttribute('src')).toBe(
      'assets/brand/header/mark.svg',
    );
    expect(setup('wordmark').querySelector('img')?.getAttribute('src')).toBe(
      'assets/brand/header/logo.svg',
    );
  });
  it.each([
    ['mark', 'header/mark.svg', '140'],
    ['wordmark', 'header/logo.svg', '600'],
  ])(
    'selects compact %s in the server picture, falling back to full artwork',
    (variant, file, width) => {
      setup();
      const fixture = TestBed.createComponent(Logo);
      fixture.componentRef.setInput('compact', variant);
      fixture.componentRef.setInput('override', {
        light: 'header/en.svg',
        width: 700,
        height: 140,
      });
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      const source = root.querySelector('source[media="(width < 40rem)"]');
      expect(root.querySelectorAll('img')).toHaveLength(1);
      expect(source?.getAttribute('srcset')).toBe('assets/brand/' + file);
      expect(source?.getAttribute('width')).toBe(width);
      expect(sizingStyle(root)).toContain('--bx-logo-ratio: 700 / 140;');
      expect(sizingStyle(root)).toContain(`--bx-logo-compact-ratio: ${width} / 140;`);
      expect(root.querySelector('img')?.getAttribute('src')).toBe('assets/brand/header/en.svg');
      expect(root.querySelector('img')?.getAttribute('alt')).toBe('Acme Studio');
    },
  );
});
