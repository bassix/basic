import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type ComponentFixture, TestBed } from '@angular/core/testing';

import { polyfillDialog } from '../../testing/dialog';
import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { Lightbox } from './lightbox';

const ITEMS = [
  { src: '/media/a/1920.webp', alt: 'First' },
  { src: '/media/b/1920.webp', alt: '' },
];

beforeAll(polyfillDialog);

afterEach(() => {
  document.body.replaceChildren();
  document.body.style.overflow = '';
});

async function open(): Promise<{ fixture: ComponentFixture<Lightbox>; root: HTMLElement }> {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage();
  const fixture = TestBed.createComponent(Lightbox);

  fixture.componentRef.setInput('items', ITEMS);
  fixture.componentRef.setInput('open', true);
  await settle(fixture);
  document.body.append(fixture.nativeElement as HTMLElement);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

describe('Lightbox', () => {
  it('renders the figure only while open, so closed viewers cannot load their rendition', async () => {
    const { fixture, root } = await open();
    expect(root.querySelectorAll('figure img')).toHaveLength(1);
    fixture.componentRef.setInput('open', false);
    await settle(fixture);
    expect(root.querySelector('figure')).toBeNull();
    expect(root.querySelector('img')).toBeNull();
  });

  it('supports Home and End alongside wrapping arrow keys', async () => {
    const { fixture, root } = await open();
    const press = async (key: string): Promise<void> => {
      find(root, 'dialog').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      await settle(fixture);
    };
    await press('End');
    expect(fixture.componentInstance.index()).toBe(1);
    await press('ArrowRight');
    expect(fixture.componentInstance.index()).toBe(0);
    await press('ArrowLeft');
    expect(fixture.componentInstance.index()).toBe(1);
    await press('Home');
    expect(fixture.componentInstance.index()).toBe(0);
  });

  it('has no arrows for a single image', async () => {
    const { fixture, root } = await open();
    fixture.componentRef.setInput('items', ITEMS.slice(0, 1));
    await settle(fixture);
    expect(root.querySelector('.arrow')).toBeNull();
    expect(root.querySelectorAll('figure')).toHaveLength(1);
  });

  it('names the opening once and announces changes through one live line without renaming the dialog', async () => {
    const { fixture, root } = await open();
    expect(find(root, 'h2').textContent).toBe('Image 1 of 2');
    expect(find(root, 'dialog').getAttribute('aria-label')).toBe('Image 1 of 2');
    expect(find(root, '.live').textContent).toBe('');
    find<HTMLButtonElement>(root, '.next button').click();
    await settle(fixture);
    expect(find(root, 'h2').textContent).toBe('Image 2 of 2');
    expect(find(root, 'dialog').getAttribute('aria-label')).toBe('Image 1 of 2');
    expect(find(root, '.live').textContent).toBe('Image 2 of 2');
    expect(root.querySelectorAll('[aria-live="polite"]:not(:empty)')).toHaveLength(1);
    expect(find(root, 'figure img').getAttribute('alt')).toBe('');
  });
  it('keeps the arrows named buttons around the figure and links the largest rendition', async () => {
    const { root } = await open();
    const stage = find(root, '.stage');

    expect(
      Array.from(stage.children).map(node => node.tagName.toLowerCase() + '.' + node.className),
    ).toEqual(['bx-icon-button.arrow previous', 'figure.', 'bx-icon-button.arrow next']);
    expect(find(root, '.previous button').getAttribute('aria-label')).toBe('Previous image');
    expect(find(root, '.next button').getAttribute('aria-label')).toBe('Next image');

    const original = find<HTMLAnchorElement>(root, 'figure .original');

    expect(original.getAttribute('href')).toBe('/media/a/1920.webp');
    expect(original.textContent).toBe('View original');
    expect(original.getAttribute('target')).toBeNull();
    expect(find(root, 'figcaption').textContent).toBe('First');
  });

  it('follows the stepped image with the original link', async () => {
    const { fixture, root } = await open();

    find<HTMLButtonElement>(root, '.next button').click();
    await settle(fixture);

    expect(find(root, 'figure .original').getAttribute('href')).toBe('/media/b/1920.webp');
  });

  it('overlays the arrows below md and leaves the layout from md unchanged', () => {
    const scss = readFileSync(join(__dirname, 'lightbox.scss'), 'utf8');

    expect(scss).toMatch(/\.arrow \{\s*@apply max-md:absolute[^;]*max-md:bg-surface\/80/);
    expect(scss).toMatch(/\.previous \{\s*@apply max-md:left-2/);
    expect(scss).toMatch(/\.next \{\s*@apply max-md:right-2/);
    expect(scss).toMatch(/\.original \{[^}]*md:hidden/);
    // the larger arrow size is declared inside the below-md media query only, so from md the buttons stay 40 px
    expect(scss).toMatch(
      /@media \(width < 48rem\) \{\s*\.arrow \{\s*--bx-button-md-min-height: var\(--bx-button-lg-min-height\);/,
    );
    expect(scss.replace(/@media \(width < 48rem\) \{[\s\S]*?\n {2}\}\n/, '')).not.toContain(
      '--bx-button-md-min-height',
    );
    // nothing outside a max-md or md prefix moves the arrows
    expect(scss).not.toMatch(/\.arrow \{[^}]*@apply (?!max-md:)\S*absolute/);
  });
});
