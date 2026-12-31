import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { DOCUMENT } from '@angular/common';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTranslocoScope } from '@jsverse/transloco';

import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { CONTENT_FORMATTING_FEATURES } from '../styleguide-pages';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideFormatting } from './styleguide-formatting';

@Component({
  imports: [StyleguideFormatting],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-formatting />',
})
class Host {}

const normalize = (text: string | null): string => text?.replace(/\s+/g, ' ').trim() ?? '';
const bodyOf = (root: ParentNode, id: string): HTMLElement =>
  find(root, '#content-formatting-' + id + ' bx-rich-text .body');

async function render(): Promise<HTMLElement> {
  TestBed.configureTestingModule({ providers: provideCoreTexts() });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);
  await settle(fixture);
  await settle(fixture);
  return fixture.nativeElement as HTMLElement;
}

describe('StyleguideFormatting', () => {
  it('renders the demo once in file order, without the retired HTML, gallery or contact examples', async () => {
    const root = await render();
    const section = find(root, '#content-formatting');
    expect(section.querySelector('h2')?.textContent).toBe('Markdown');
    expect(
      Array.from(section.querySelectorAll('bx-styleguide-section > section'), node => node.id),
    ).toEqual(
      [
        'headings',
        'paragraphs',
        'emphasis',
        'links',
        'image',
        'unordered',
        'ordered',
        'tasks',
        'quote',
        'code',
        'table',
        'rule',
        'escaping',
      ].map(id => 'content-formatting-' + id),
    );
    expect(section.querySelectorAll('bx-rich-text')).toHaveLength(13);
    expect(section.querySelectorAll('details > pre > code')).toHaveLength(13);
    expect(root.querySelector('#content-formatting-html')).toBeNull();
    expect(root.querySelector('#content-formatting-gallery')).toBeNull();
    expect(root.querySelector('#content-formatting-contacts')).toBeNull();
    expect(root.querySelector('#content-formatting-footnote')).toBeNull();
  });

  it('renders each Markdown feature with its own distinct content and structure', async () => {
    const root = await render();
    const body = (id: string): HTMLElement => bodyOf(root, id);
    expect(Array.from(body('headings').children, h => [h.tagName, h.textContent])).toEqual(
      [1, 2, 3, 4, 5, 6].map(n => ['H' + n, 'Heading ' + n]),
    );
    expect(body('paragraphs').querySelectorAll('p')).toHaveLength(2);
    expect(body('paragraphs').querySelectorAll('br')).toHaveLength(1);
    expect(normalize(body('paragraphs').querySelector('p')?.textContent ?? null)).toBe(
      'A paragraph is ordinary body text. A blank line starts a new paragraph.',
    );
    expect(find(body('emphasis'), 'strong').textContent).toBe('bold');
    expect(find(body('emphasis'), 'em').textContent).toBe('italic');
    expect(find(body('emphasis'), 'em strong').textContent).toBe('bold and italic');
    expect(find(body('emphasis'), 'del').textContent).toBe('struck through');
    expect(Array.from(body('links').querySelectorAll('a'), a => a.textContent)).toEqual([
      'link with text',
      'link with a title',
      'https://example.com',
    ]);
    expect(find(body('links'), 'a[title]').getAttribute('title')).toBe('Link title');
    expect(Array.from(body('links').querySelectorAll('a'), a => a.getAttribute('href'))).toEqual(
      Array(3).fill('https://example.com'),
    );
    expect(body('unordered').querySelectorAll(':scope > ul > li')).toHaveLength(3);
    expect(Array.from(body('unordered').querySelectorAll('li li'), li => li.textContent)).toEqual([
      'Nested item',
      'Another nested item',
    ]);
    expect(body('ordered').querySelectorAll(':scope > ol:not([class]) > li')).toHaveLength(3);
    expect(Array.from(body('ordered').querySelectorAll('li li'), li => li.textContent)).toEqual([
      'Substep',
      'Substep',
    ]);
    const tasks = Array.from(body('tasks').querySelectorAll('input'));
    expect(tasks.map(input => [input.type, input.disabled, input.checked])).toEqual([
      ['checkbox', true, true],
      ['checkbox', true, false],
    ]);
    expect(normalize(body('tasks').textContent)).toBe('Completed task Open task');
    expect(find(body('quote'), 'blockquote blockquote p').textContent).toBe('A nested quotation.');
    expect(find(body('code'), 'p code').textContent).toBe('const antwort = 42;');
    expect(find(body('code'), 'pre code').textContent).toBe(
      '// Codeblock mit Sprachangabe\nfunction hallo(name) {\n  return `Hallo ${name}!`;\n}\n',
    );
    expect(Array.from(body('table').querySelectorAll('th, td'), cell => cell.textContent)).toEqual([
      'Left-aligned',
      'Centered',
      'Right-aligned',
      'Apple',
      'Fruit',
      '1,20 €',
      'Carrot',
      'Vegetable',
      '0,80 €',
    ]);
    expect(Array.from(body('rule').children, element => element.tagName)).toEqual(['P', 'HR', 'P']);
    expect(normalize(body('rule').textContent)).toBe(
      'Text before the thematic break. Text after the thematic break.',
    );
    expect(normalize(body('escaping').textContent)).toBe(
      'Special characters are escaped with a backslash: *not italic*, # not a heading.',
    );
    expect(body('escaping').querySelector('em, h1')).toBeNull();
  });

  it('renders a same-origin image with its real bundled dimensions and Markdown source', async () => {
    const root = await render();
    const body = bodyOf(root, 'image');
    expect(body.querySelectorAll('img')).toHaveLength(1);
    const image = find<HTMLImageElement>(body, 'img');
    expect(image.getAttribute('src')).toBe('/assets/block-samples/entrance.svg');
    expect(image.alt).toBe('Alternative text for the image');
    expect(image.getAttribute('title')).toBe('Optional image title');
    expect(image.getAttribute('width')).toBe('1200');
    expect(image.getAttribute('height')).toBe('800');
    const asset = readFileSync(join(process.cwd(), 'assets/block-samples/entrance.svg'), 'utf8');
    expect(asset).toContain('<svg');
    expect(asset).toContain('width="1200" height="800"');
    expect(find(root, '#content-formatting-image > details code').textContent).toBe(
      '![Alternative text for the image](/assets/block-samples/entrance.svg "Optional image title")',
    );
  });

  it('keeps source and rendered content distinct and localized in every section without leaking labels', async () => {
    TestBed.configureTestingModule({ providers: provideCoreTexts() });
    await useLanguage();
    const fixture = TestBed.createComponent(Host);
    const document = TestBed.inject(DOCUMENT);
    const codeSamples = new Set<string>();
    for (const locale of SUPPORTED_LOCALES) {
      await useLanguage(locale);
      await settle(fixture);
      await settle(fixture);
      const catalogue = JSON.parse(
        readFileSync(join(process.cwd(), 'libs/core/i18n', locale, 'styleguide.json'), 'utf8'),
      ) as {
        formatting: {
          examples: Record<string, string>;
          samples: Record<string, { source: string; html: string }>;
        };
      };
      expect(Object.keys(catalogue.formatting.samples)).toEqual([...CONTENT_FORMATTING_FEATURES]);
      const root = fixture.nativeElement as HTMLElement;
      const contents = new Set<string>();
      for (const id of CONTENT_FORMATTING_FEATURES) {
        const sample = catalogue.formatting.samples[id];
        if (sample === undefined) throw new Error('Missing sample ' + id);
        const section = find(root, '#content-formatting-' + id);
        const body = bodyOf(root, id);
        const expected = document.createElement('div');
        expected.innerHTML = sample.html;
        expect(normalize(body.textContent)).toBe(normalize(expected.textContent));
        expect(find(section, ':scope > details code').textContent).toBe(sample.source);
        expect(find(section, ':scope > h2').textContent).toBe(catalogue.formatting.examples[id]);
        contents.add(normalize(body.textContent));
        for (const node of [body, ...body.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li, pre')]) {
          expect(normalize(node.textContent)).not.toBe(catalogue.formatting.examples[id]);
        }
        expect(sample.source).not.toContain('[^1]');
        if (id === 'code') codeSamples.add(sample.source.split('```js')[1] ?? '');
      }
      expect(contents.size).toBe(13);
      expect(bodyOf(root, 'image').querySelector('img[src]')?.getAttribute('width')).toBe('1200');
      expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
    }
    expect(codeSamples.size).toBe(1);
  });
});
