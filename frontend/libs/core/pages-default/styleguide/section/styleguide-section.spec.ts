import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTransloco } from '@jsverse/transloco';

import { StyleguideSection } from './styleguide-section';

@Component({
  imports: [StyleguideSection],
  template: `<bx-styleguide-section
    anchor="demo"
    titleKey="demo.title"
    whenKey="demo.when"
    [noteKey]="note"
    [code]="code"
  >
    <p class="projected">Example</p>
  </bx-styleguide-section>`,
})
class Host {
  public code: string | undefined = '<b>x</b>';
  public note: string | undefined;
}

function render(code?: string, note?: string): HTMLElement {
  TestBed.configureTestingModule({
    providers: [provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } })],
  });
  const fixture = TestBed.createComponent(Host);

  fixture.componentInstance.code = code;
  fixture.componentInstance.note = note;
  fixture.detectChanges();

  return fixture.nativeElement as HTMLElement;
}

describe('StyleguideSection', () => {
  it('preserves the shared flex layout used by the non-CMS visual baselines', () => {
    // JSDOM cannot measure the one-pixel height difference between grid and flex specimens.
    const scss = readFileSync(join(__dirname, 'styleguide-section.scss'), 'utf8');
    const example = /^ {2}\.example \{\s*([^}]+)\}/m.exec(scss)?.[1]?.trim();

    expect(example).toBe('@apply flex min-w-0 flex-col gap-4;');
  });

  it('has the anchor as id, a heading that labels the section and the projected example', () => {
    const root = render('<b>x</b>');
    const section = root.querySelector('section');

    expect(section?.id).toBe('demo');
    // the screenshot of the visual project (#391) finds the section by this attribute
    expect(section?.getAttribute('data-visual')).toBe('demo');
    expect(section?.getAttribute('aria-labelledby')).toBe('demo-title');
    expect(root.querySelector('h2')?.id).toBe('demo-title');
    expect(root.querySelector('h2')?.textContent).toContain('demo.title');
    expect(root.querySelector('.example .projected')?.textContent).toBe('Example');
  });

  it('shows the "When to use" line with its label', () => {
    const when = render('x').querySelector('.when');

    expect(when?.textContent).toContain('styleguide.frame.when');
    expect(when?.textContent).toContain('demo.when');
  });

  it('puts the code as text into a collapsed details element', () => {
    const root = render('<b>x</b>');
    const details = root.querySelector('details');

    expect(details?.open).toBe(false);
    expect(details?.querySelector('summary')?.textContent).toContain('styleguide.frame.code');
    expect(details?.querySelector('pre code')?.textContent).toBe('<b>x</b>');
    expect(details?.querySelector('pre b')).toBeNull();
  });

  it('renders no details element without code', () => {
    expect(render(undefined).querySelector('details')).toBeNull();
  });

  it('shows a note after the example, in the frame and not in the example', () => {
    const note = render('x', 'demo.note').querySelector('.example + .note');

    expect(note?.tagName).toBe('P');
    expect(note?.textContent).toContain('demo.note');
  });

  it('renders no note without a key', () => {
    expect(render('x').querySelector('.note')).toBeNull();
  });
});
