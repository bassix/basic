import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { compile } from 'sass';

import { find } from '../../testing/dom';

import { PageHead } from './page-head';

@Component({
  imports: [PageHead],
  template: `<bx-page-head
    heading="Windows"
    breadcrumbLabel="Breadcrumb"
    [breadcrumbs]="trail"
    [tone]="tone"
    [align]="align"
    [dateStyle]="dateStyle"
  >
    <span eyebrow>Our range</span>
    <time datetime="2026-12-02">2 December 2026</time>
  </bx-page-head>`,
})
class Host {
  public readonly trail = [{ label: 'Home', href: '/en' }, { label: 'Windows' }];
  public tone: 'default' | 'dark' | 'dark-gradient' = 'default';
  public align: 'column' | 'content' = 'column';
  public dateStyle: 'default' | 'mono-accent' = 'default';
}

function render(
  tone: 'default' | 'dark' | 'dark-gradient',
  align: 'column' | 'content' = 'column',
  dateStyle: 'default' | 'mono-accent' = 'default',
): HTMLElement {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(Host);

  fixture.componentInstance.tone = tone;
  fixture.componentInstance.align = align;
  fixture.componentInstance.dateStyle = dateStyle;
  fixture.detectChanges();

  return fixture.nativeElement as HTMLElement;
}

describe('PageHead tone', () => {
  it('styles a projected date across the head view boundary when the mono option is set', () => {
    const style = document.createElement('style');
    style.textContent = compile(join(__dirname, '../../basics/_page-head.scss')).css;
    document.head.append(style);
    try {
      const root = render('default', 'column', 'mono-accent');
      expect(getComputedStyle(find(root, 'time')).fontFamily).toBe('var(--bx-font-mono)');
    } finally {
      style.remove();
    }
  });
  it('applies optional colour and date roles without changing the heading or timestamp', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(PageHead);
    fixture.componentRef.setInput('heading', 'Article');
    fixture.componentRef.setInput('dateStyle', 'mono-accent');
    fixture.componentRef.setInput('eyebrowTone', 'primary');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.getAttribute('data-date-style')).toBe('mono-accent');
    expect(root.getAttribute('data-eyebrow-tone')).toBe('primary');
    expect(find(root, 'h1').textContent).toBe('Article');
  });
  it.each(['default', 'dark', 'dark-gradient'] as const)(
    'gives projected content the shared surface roles on the %s head',
    tone => {
      const style = document.createElement('style');
      style.textContent = compile(join(__dirname, '../../basics/_surfaces.scss')).css;
      document.head.append(style);

      try {
        const head = find(render(tone), 'bx-page-head');
        expect(head.getAttribute('data-surface')).toBe(tone === 'default' ? null : 'band-dark');
        expect(find(head, 'time').getAttribute('datetime')).toBe('2026-12-02');
        for (const [role, onBand] of Object.entries({
          'on-surface': 'on-band-dark',
          'on-surface-variant': 'on-band-dark-variant',
          heading: 'on-band-dark',
          link: 'on-band-dark-link',
          primary: 'on-band-dark-link',
          'focus-ring': 'on-band-dark',
        })) {
          expect(getComputedStyle(head).getPropertyValue(`--bx-${role}`).trim()).toBe(
            tone === 'default' ? '' : `var(--bx-${onBand})`,
          );
        }
      } finally {
        style.remove();
      }
    },
  );

  it('keeps the starter output without a tone: no tone attribute, the heading and an empty eyebrow slot', () => {
    const root = render('default');
    const head = find(root, 'bx-page-head');

    expect(head.hasAttribute('data-tone')).toBe(false);
    expect(head.hasAttribute('data-align')).toBe(false);
    expect(find(root, 'bx-breadcrumbs').hasAttribute('data-tone')).toBe(false);
    expect(find(root, 'h1').textContent.trim()).toBe('Windows');
  });

  it.each(['dark', 'dark-gradient'] as const)('marks %s as dark for its trail', tone => {
    const root = render(tone);

    expect(find(root, 'bx-page-head').getAttribute('data-tone')).toBe(tone);
    expect(find(root, 'bx-breadcrumbs').getAttribute('data-tone')).toBe('dark');
    expect(find(root, '.eyebrow').textContent.trim()).toBe('Our range');
    expect(root.innerHTML.indexOf('class="eyebrow"')).toBeLessThan(root.innerHTML.indexOf('<h1'));
  });
});

describe('PageHead align', () => {
  it('marks the head aligned to the content edge only when asked', () => {
    expect(find(render('default', 'content'), 'bx-page-head').getAttribute('data-align')).toBe(
      'content',
    );
  });
});

describe('PageHead beside without a picture', () => {
  it('keeps the content edge: a rule for align content outranks and follows the reading-column fallback', () => {
    const scss = readFileSync(join(__dirname, 'page-head.scss'), 'utf8').replace(/\s+/g, ' ');
    const fallback = scss.indexOf('.frame:has(.wide:empty) {');
    const edge = scss.indexOf(
      ":host([data-media='beside'][data-align='content']) .frame:has(.wide:empty) .column {",
    );

    expect(fallback).toBeGreaterThan(-1);
    expect(edge).toBeGreaterThan(fallback);
    expect(scss.slice(edge, edge + 200)).toContain('md:max-w-page-wide');
  });
});

describe('PageHead media breakpoint', () => {
  it.each(['md', 'lg'] as const)(
    'uses %s only for beside media and preserves the no-picture fallback',
    breakpoint => {
      TestBed.configureTestingModule({ providers: [provideRouter([])] });
      const fixture = TestBed.createComponent(PageHead);
      fixture.componentRef.setInput('heading', 'A long title');
      fixture.componentRef.setInput('media', 'beside');
      fixture.componentRef.setInput('mediaBreakpoint', breakpoint);
      fixture.componentRef.setInput('mediaSpan', 4);
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      expect(root.getAttribute('data-media-breakpoint')).toBe(breakpoint === 'lg' ? 'lg' : null);
      expect(root.getAttribute('data-media-span')).toBe('4');
      expect(find(root, '.wide').children).toHaveLength(0);
      const scss = readFileSync(join(__dirname, 'page-head.scss'), 'utf8').replace(/\s+/g, ' ');
      const selector = "[data-media='beside']";
      expect(
        scss.slice(
          scss.indexOf(':host(' + selector + ')'),
          scss.indexOf(':host(' + selector + ')') + 200,
        ),
      ).toContain('md:grid');
      // Hyphenate long mobile titles, but move whole words to the next line on desktop; retain the overflow fallback.
      expect(scss).toContain('text-balance wrap-anywhere hyphens-auto md:hyphens-manual');
    },
  );

  it('restores the stacked layout only between md and lg, including the more specific empty-picture frame', () => {
    const scss = readFileSync(join(__dirname, 'page-head.scss'), 'utf8').replace(/\s+/g, ' ');
    const delayed = scss.slice(
      scss.indexOf(":host([data-media='beside'][data-media-breakpoint='lg'])"),
    );

    expect(delayed).toContain('.frame, .frame:has(.wide:empty) { @apply md:max-lg:contents; }');
    expect(delayed).toContain('.outer { @apply md:max-lg:px-gutter; }');
    expect(delayed).toContain('.column { @apply md:max-lg:max-w-page-column; }');
    expect(delayed).toContain('.hero { @apply md:max-lg:mt-12; }');
    expect(delayed).toContain(
      ".hero .wide, &[data-align='content'] .column { @apply md:max-lg:max-w-page-wide; }",
    );
  });

  it.each([4, 5, 6] as const)(
    'shares the %s-column picture placement at both breakpoints',
    span => {
      TestBed.configureTestingModule({ providers: [provideRouter([])] });
      const fixture = TestBed.createComponent(PageHead);
      fixture.componentRef.setInput('heading', 'A long title');
      fixture.componentRef.setInput('media', 'beside');
      fixture.componentRef.setInput('mediaSpan', span);

      for (const breakpoint of ['md', 'lg']) {
        fixture.componentRef.setInput('mediaBreakpoint', breakpoint);
        fixture.detectChanges();
        expect((fixture.nativeElement as HTMLElement).getAttribute('data-media-span')).toBe(
          span === 6 ? null : String(span),
        );
      }

      const scss = readFileSync(join(__dirname, 'page-head.scss'), 'utf8').replace(/\s+/g, ' ');
      if (span === 6) {
        expect(scss).toContain('md:grid-cols-2');
      } else {
        const placement = scss.slice(
          scss.indexOf(`:host([data-media='beside'][data-media-span='${span}'])`),
        );
        expect(placement).toContain(`.outer { @apply md:col-span-${12 - span}; }`);
        expect(placement).toContain(`.hero { @apply md:col-span-${span}; }`);
        expect(scss).toContain(
          ":host([data-media='beside'][data-media-span]) .frame { @apply md:grid-cols-12; }",
        );
      }
    },
  );
});

describe('PageHead compact breadcrumb forwarding', () => {
  it('changes public density without hiding any ancestor or changing the title', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(PageHead);
    fixture.componentRef.setInput('heading', 'Services');
    fixture.componentRef.setInput('breadcrumbs', [
      { label: 'Home', href: '/en' },
      { label: 'Services' },
    ]);
    fixture.componentRef.setInput('breadcrumbLabel', 'Breadcrumb');
    fixture.componentRef.setInput('breadcrumbDensity', 'compact');
    fixture.componentRef.setInput('breadcrumbTone', 'muted');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('bx-breadcrumbs')?.getAttribute('data-link-tone')).toBe('muted');
    expect(root.querySelector('bx-breadcrumbs')?.getAttribute('data-density')).toBe('compact');
    expect(root.querySelectorAll('li')).toHaveLength(2);
    expect(root.querySelector('h1')?.textContent).toBe('Services');
    const scss = readFileSync(join(__dirname, 'page-head.scss'), 'utf8');
    expect(/\.lead \{([^}]+)\}/.exec(scss)?.[1]).not.toMatch(/max-w-|ch/);
  });
});

describe('PageHead picture options', () => {
  it('adds the cap and frame attributes only when the options are set', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(PageHead);
    fixture.componentRef.setInput('heading', 'A title');
    fixture.detectChanges();
    const head = fixture.nativeElement as HTMLElement;

    expect(head.hasAttribute('data-media-stacked')).toBe(false);
    expect(head.hasAttribute('data-media-frame')).toBe(false);

    fixture.componentRef.setInput('mediaStackedHeight', 'compact');
    fixture.componentRef.setInput('mediaFrame', 'rounded');
    fixture.detectChanges();

    expect(head.getAttribute('data-media-stacked')).toBe('compact');
    expect(head.getAttribute('data-media-frame')).toBe('rounded');
  });

  it('publishes the cap only where the picture is stacked and frames the slot by default', () => {
    const scss = readFileSync(join(__dirname, 'page-head-media.scss'), 'utf8').replace(/\s+/g, ' ');

    expect(scss).toContain(
      ":host([data-media-stacked='compact']:not([data-media='beside'])) { --bx-head-media-fit: contain; --bx-head-media-max-height: var(--spacing-page-head-stacked);",
    );
    expect(scss).toContain(
      '@media (width < theme(--breakpoint-md)) { --bx-head-media-fit: contain;',
    );
    expect(scss).toContain(
      '@media (width < theme(--breakpoint-lg)) { --bx-head-media-fit: contain;',
    );
    expect(scss).toContain(
      ":host([data-media-frame='rounded']) .wide { @apply overflow-hidden rounded-lg shadow-medium; }",
    );
  });

  it('moves the rounded frame to the visible image only at the stacked cap, including picture and teaser images', () => {
    const css = compile(join(__dirname, 'page-head-media.scss')).css.replace(/\s+/g, ' ');
    const global = readFileSync(join(__dirname, '../../basics/_page-head.scss'), 'utf8').replace(
      /\s+/g,
      ' ',
    );
    const host = (selector: string): string =>
      `:host(${selector}) { --bx-head-media-frame-width: auto;`;

    expect(css).toContain(
      host('[data-media-stacked=compact][data-media-frame=rounded]:not([data-media=beside])'),
    );
    expect(css).toContain(
      host('[data-media-stacked=compact][data-media-frame=rounded][data-media=beside]'),
    );
    expect(css).toContain(
      host(
        '[data-media-stacked=compact][data-media-frame=rounded][data-media=beside][data-media-breakpoint=lg]',
      ),
    );
    expect(css).toContain('@apply overflow-visible rounded-none shadow-none;');
    expect(css.match(/--bx-head-media-frame-width: auto;/g)).toHaveLength(3);
    expect(css).toContain('--bx-head-media-frame-radius: var(--bx-radius-lg);');
    expect(css).toContain('--bx-head-media-frame-shadow: var(--bx-shadow-medium);');
    expect(global).toContain(':is(img[hero], picture[hero] > img, bx-blog-teaser[hero] img)');
    expect(global).toContain(
      'display: block; width: var(--bx-head-media-frame-width, 100%); max-width: 100%; height: auto; margin-inline: auto;',
    );
    expect(global).toContain(
      'border-radius: var(--bx-head-media-frame-radius, 0); box-shadow: var(--bx-head-media-frame-shadow, none);',
    );
    expect(global).toContain('bx-blog-teaser[hero] { overflow: visible; }');
  });
});
