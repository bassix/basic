import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTranslocoScope } from '@jsverse/transloco';

import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { RICH_TEXT_SAMPLE } from './rich-text-sample';
import { StyleguideRichText } from './styleguide-rich-text';

/** The sections this part renders. */
const RICH_TEXT_SECTIONS = [{ anchor: 'rich-text' }] as const;

@Component({
  imports: [StyleguideRichText],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-rich-text />',
})
class Host {}

// no HttpClient is provided: a request from the guide would fail the spec at once
async function render(): Promise<HTMLElement> {
  TestBed.configureTestingModule({ providers: provideCoreTexts() });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);

  await settle(fixture);
  await settle(fixture);

  return fixture.nativeElement as HTMLElement;
}

describe('StyleguideRichText', () => {
  it('has a heading, a "When to use" line, an example, collapsible code and a keyboard list', async () => {
    const root = await render();
    const section = find(root, `bx-styleguide-section > section#${RICH_TEXT_SECTIONS[0].anchor}`);

    expect(section.querySelector('h2')?.textContent.trim()).toBe('Rich text');
    expect(section.querySelector('.when')?.textContent.trim().length).toBeGreaterThan(20);
    expect(section.querySelector('details pre code')?.textContent).toContain('bx-rich-text');
    expect(section.querySelectorAll('bx-styleguide-notes li').length).toBeGreaterThanOrEqual(3);
    expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
  });

  it('shows the markup of the Markdown pipeline: headings, lists, quote, code block, table', async () => {
    const root = await render();
    const body = find(root, 'bx-rich-text .body');

    expect(Array.from(body.querySelectorAll('h2, h3, h4, h5, h6')).map(h => h.localName)).toEqual([
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
    ]);
    expect(body.querySelectorAll('ul, ol, blockquote, hr, pre > code')).toHaveLength(5);
    expect(body.querySelectorAll('table > thead th')).toHaveLength(2);
    expect(body.querySelector('.code-language')?.textContent).toBe('TypeScript');
    expect(body.querySelector('pre > code .hljs-keyword')?.textContent).toBe('function');
  });

  it('turns both contact placeholders into contact links decoded from made-up values', async () => {
    const root = await render();

    expect(root.querySelector('span.bx-contact')).toBeNull();
    expect(
      Array.from(root.querySelectorAll('td bx-contact-link a')).map(a => a.getAttribute('href')),
    ).toEqual(['mailto:info@example.com', 'tel:+000000000000']);
    expect(RICH_TEXT_SAMPLE).not.toMatch(/@|\d{6,}/);
  });
});
