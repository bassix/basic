import { execFileSync } from 'node:child_process';

import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { RichText } from './rich-text';

const LISTS = `
<ul><li>Bullet item<ol><li>Nested number</li></ol></li></ul>
<ol><li>Numbered item<ul><li>Nested bullet</li></ul></li></ol>
<ol class="bx-content-steps"><li>First step<ul><li>Nested bullet</li></ul></li><li>Second step<ol><li>Nested number</li></ol></li></ol>
<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" disabled checked>Completed</li></ul>`;

@Component({
  imports: [RichText],
  template: '<bx-rich-text [html]="html" [responsiveMedia]="responsiveMedia()" />',
})
class Host {
  public html = LISTS;
  public readonly responsiveMedia = signal(false);
}

describe('rich-text list styles', () => {
  let stylesheet: HTMLStyleElement;

  beforeAll(() => {
    // Jest strips component SCSS: compile the production rules and flatten nesting for jsdom.
    const [css, bytes] = JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
          import { readFileSync } from 'node:fs';
          import { createRequire } from 'node:module';
          import * as sass from 'sass';
          import postcss from 'postcss';
          import tailwind from '@tailwindcss/postcss';
          import { getSupportedBrowsers, transformSupportedBrowsersToTargets } from '@angular/build/private';
          const { transform } = createRequire(import.meta.resolve('@angular/build'))('esbuild');
          const files = ['rich-text.scss', 'rich-text-editorial.scss'];
          const styles = [];
          for (const file of files) {
            const path = 'libs/core/components/rich-text/' + file;
            const result = await postcss([tailwind({ optimize: false })])
              .process(sass.compile(path).css, { from: path });
            const minified = await transform(result.css, {
              loader: 'css', minify: true, supported: { nesting: false },
              target: transformSupportedBrowsersToTargets(getSupportedBrowsers(process.cwd(), { warn() {} })),
            });
            styles.push(minified.code);
          }
          process.stdout.write(JSON.stringify([
            readFileSync('node_modules/tailwindcss/preflight.css', 'utf8') + styles.join('\\n'),
            styles.map(css => Buffer.byteLength(css)),
          ]));
          `,
        ],
        { encoding: 'utf8' },
      ),
    ) as [string, number[]];
    for (const size of bytes) expect(size).toBeLessThanOrEqual(7000);
    stylesheet = document.createElement('style');
    stylesheet.textContent = css;
    document.head.append(stylesheet);
  });

  afterAll(() => stylesheet?.remove());

  it('keeps the step counter through every compiled before utility', () => {
    function flatten(list: CSSRuleList): CSSRule[] {
      return Array.from(list).flatMap(rule =>
        'cssRules' in rule ? flatten((rule as CSSGroupingRule).cssRules) : [rule],
      );
    }
    if (!stylesheet.sheet) throw new Error('Missing compiled stylesheet');
    const rules = flatten(stylesheet.sheet.cssRules).filter(
      (rule): rule is CSSStyleRule =>
        rule instanceof CSSStyleRule &&
        /ol\.bx-content-steps\s*>\s*li::?before/.test(rule.selectorText),
    );
    const values = (property: string) =>
      rules.map(rule => rule.style.getPropertyValue(property)).filter(Boolean);
    expect(new Set(values('content'))).toEqual(new Set(['var(--tw-content)']));
    expect(new Set(values('--tw-content'))).toEqual(new Set(['counter(list-item)']));
  });

  it('marks only editorial paragraphs with the generated opening bold class', async () => {
    TestBed.configureTestingModule({ providers: provideCoreTexts() });
    await useLanguage();
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.html =
      '<p class="bx-content-lead"><strong>First</strong> word</p><p>A <strong>later</strong> word</p>';
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const width = (selector: string) => getComputedStyle(find(root, selector)).borderLeftWidth;
    expect(width('p.bx-content-lead')).toBe('0px');
    fixture.componentInstance.responsiveMedia.set(true);
    await settle(fixture);
    expect(width('p.bx-content-lead')).toBe('4px');
    expect(width('p:last-child')).toBe('0px');
  });

  it('keeps navigation markup through sanitizing and limits the hyphenation override to its lists', async () => {
    TestBed.configureTestingModule({ providers: provideCoreTexts() });
    await useLanguage();
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.html =
      '<nav aria-label="Sections"><ul><li><a href="#section">Navigation</a></li></ul>' +
      '<ol><li><a href="#section">Ordered navigation</a></li></ol></nav>' +
      '<table><tbody><tr><td>Label</td><td><ul><li>Prose with ' +
      '<a href="#section">an embedded link</a>.</li></ul></td></tr></tbody></table>';
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const navigation = find(root, 'nav');
    expect(navigation.getAttribute('aria-label')).toBe('Sections');
    expect(navigation.querySelectorAll('a')).toHaveLength(2);
    for (const link of navigation.querySelectorAll('a')) {
      expect(getComputedStyle(link).hyphens).toBe('none');
      expect(getComputedStyle(link).overflowWrap).toBe('break-word');
    }
    // jsdom does not resolve inherited hyphenation. An empty value here confirms no local override.
    expect(getComputedStyle(find(root, 'td li a')).hyphens).toBe('');
  });

  it.each([false, true])(
    'shares default list geometry and limits numbered cards to the explicit class (responsive media: %s)',
    async responsiveMedia => {
      TestBed.configureTestingModule({ providers: provideCoreTexts() });
      await useLanguage();
      const fixture = TestBed.createComponent(Host);
      fixture.componentInstance.responsiveMedia.set(responsiveMedia);
      await settle(fixture);
      const root = fixture.nativeElement as HTMLElement;
      const body = find(root, 'bx-rich-text .body');
      const bullet = find(body, ':scope > ul:not([class])');
      const ordered = find(body, ':scope > ol:not([class])');
      const steps = find(body, ':scope > ol.bx-content-steps');
      const geometry = (element: Element): Record<string, string> => {
        const style = getComputedStyle(element);
        return Object.fromEntries(
          [
            'padding-top',
            'padding-right',
            'padding-bottom',
            'padding-left',
            'margin-top',
            'margin-right',
            'margin-bottom',
            'margin-left',
            'gap',
            'list-style-position',
            'line-height',
            'color',
          ].map(key => [key, style.getPropertyValue(key)]),
        );
      };
      const defaults = geometry(bullet);
      expect(defaults['padding-left']).not.toBe('');
      expect(defaults['gap']).not.toBe('');
      expect(geometry(ordered)).toEqual(defaults);
      expect(getComputedStyle(bullet).listStyleType).toBe('disc');
      expect(getComputedStyle(ordered).listStyleType).toBe('decimal');
      expect(getComputedStyle(steps).listStyleType).toBe('none');
      expect(geometry(steps)['padding-left']).not.toBe(defaults['padding-left']);
      expect(geometry(steps)['gap']).not.toBe(defaults['gap']);
      expect(getComputedStyle(find(steps, ':scope > li')).borderTopWidth).toBe('1px');

      // Mixed nesting, including within steps, retains native list styles and no card decorations.
      const nestedDefaults = geometry(find(bullet, 'ol'));
      for (const list of body.querySelectorAll('li > ul, li > ol')) {
        expect(geometry(list)).toEqual(nestedDefaults);
        expect(getComputedStyle(list).paddingLeft).toBe(defaults['padding-left']);
        expect(getComputedStyle(list).gap).toBe(defaults['gap']);
        expect(getComputedStyle(list).listStyleType).toBe(
          list.localName === 'ol' ? 'decimal' : 'disc',
        );
      }
      const plainItem = find(bullet, ':scope > li');
      for (const item of body.querySelectorAll('ol:not([class]) > li, li > ul > li')) {
        expect(geometry(item)).toEqual(geometry(plainItem));
        expect(getComputedStyle(item).borderTopWidth).toBe('0px');
      }
      const task = find(body, '.task-list-item');
      expect(find<HTMLInputElement>(task, 'input').disabled).toBe(true);
      expect(find<HTMLInputElement>(task, 'input').checked).toBe(true);
      expect(getComputedStyle(task).listStyleType).toBe('none');
      expect(getComputedStyle(task).marginLeft).not.toBe(getComputedStyle(plainItem).marginLeft);
    },
  );
});
