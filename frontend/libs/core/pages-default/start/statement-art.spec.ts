import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';

import { StatementArt } from './statement-art';

@Component({
  imports: [StatementArt],
  template: `<bx-statement-art [variant]="variant()" />`,
})
class Host {
  public readonly variant = signal<'code' | 'languages' | 'colors'>('code');
}

describe('StatementArt', () => {
  async function render(variant: 'code' | 'languages' | 'colors'): Promise<HTMLElement> {
    const fixture = TestBed.createComponent(Host);

    fixture.componentInstance.variant.set(variant);
    await fixture.whenStable();

    return fixture.nativeElement as HTMLElement;
  }

  it.each([
    ['code', '.bracket'],
    ['languages', '.disc-a'],
    ['colors', '.swatch-a'],
  ] as const)('draws the %s composition and none of the others', async (variant, shape) => {
    const root = await render(variant);
    const own = new Set(['.bracket', '.disc-a', '.swatch-a']);

    expect(root.querySelector(shape)).not.toBeNull();
    own.delete(shape);

    for (const other of own) {
      expect({ other, found: root.querySelector(other) !== null }).toEqual({ other, found: false });
    }
  });

  it('draws six overlapping circles for the languages', async () => {
    const root = await render('languages');

    expect(root.querySelectorAll('circle[class^="disc-"]')).toHaveLength(6);
  });

  it.each(['code', 'languages', 'colors'] as const)(
    'hides the %s artwork from assistive technology',
    async variant => {
      const svg = find(await render(variant), 'svg');

      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('focusable')).toBe('false');
      expect(svg.querySelector('title, desc, text')).toBeNull();
    },
  );

  it.each(['code', 'languages', 'colors'] as const)(
    'carries no color of its own in the %s markup, the stylesheet picks token colors',
    async variant => {
      const root = await render(variant);
      const markup = root.innerHTML;

      expect(markup).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(markup).not.toMatch(/rgb|hsl|oklch/i);

      for (const shape of Array.from(root.querySelectorAll('svg *'))) {
        for (const attribute of ['fill', 'stroke', 'style', 'color', 'stop-color']) {
          expect({ shape: shape.tagName, attribute, has: shape.hasAttribute(attribute) }).toEqual({
            shape: shape.tagName,
            attribute,
            has: false,
          });
        }
      }
    },
  );
});
