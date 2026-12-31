import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';
import { type IconName } from '../icon/icons';

import { Badge, type BadgeTone } from './badge';

@Component({
  imports: [Badge],
  template: `<bx-badge [tone]="tone()" [icon]="icon()">Failed</bx-badge>`,
})
class Host {
  public readonly tone = signal<BadgeTone>('neutral');
  public readonly icon = signal<IconName | null | undefined>(undefined);
}

function render(): { host: Host; root: HTMLElement; update: () => void } {
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  return {
    host: fixture.componentInstance,
    root: fixture.nativeElement as HTMLElement,
    update: () => fixture.detectChanges(),
  };
}

@Component({
  imports: [Badge],
  template: `<bx-badge wrap>Hidden: no ready mail account</bx-badge>`,
})
class WrappingHost {}

describe('Badge', () => {
  it('marks a badge that wraps its text, and leaves the single line to every other badge', () => {
    const wrapping = TestBed.createComponent(WrappingHost);

    wrapping.detectChanges();

    expect(find(wrapping.nativeElement as HTMLElement, 'bx-badge').hasAttribute('data-wrap')).toBe(
      true,
    );
    expect(find(render().root, 'bx-badge').hasAttribute('data-wrap')).toBe(false);
  });

  it('says the status in words, whatever the tone', () => {
    const { host, root, update } = render();

    for (const tone of ['neutral', 'success', 'warning', 'error', 'info'] as const) {
      host.tone.set(tone);
      update();

      expect(find(root, '.badge').textContent?.trim()).toBe('Failed');
      expect(find(root, 'bx-badge').getAttribute('data-tone')).toBe(tone);
    }
  });

  it('adds the shape of an icon for each tone except neutral, so color is not the only sign', () => {
    const { host, root, update } = render();
    const shapes = new Set<string>();

    expect(root.querySelector('bx-icon')).toBeNull();

    for (const tone of ['success', 'warning', 'error', 'info'] as const) {
      host.tone.set(tone);
      update();
      const svg = find(root, 'bx-icon svg');

      shapes.add(find(svg, 'path').getAttribute('d') ?? '');
      expect(svg.getAttribute('aria-hidden')).toBe('true');
    }

    expect(shapes.size).toBe(4);
  });

  it('uses a filled pill, a bounded truncated label and the neutral surface pair', () => {
    const styles = readFileSync(join(__dirname, 'badge.scss'), 'utf8');
    const badge = /\.badge\s*\{([^}]+)}/.exec(styles)?.[1] ?? '';
    expect(badge).toContain('rounded-full');
    for (const utility of ['min-h-6', 'px-3', 'py-1', 'max-w-full', 'whitespace-nowrap'])
      expect(badge).toContain(utility);
    expect(styles).toMatch(/\.text\s*\{\s*@apply truncate;/);
    expect(styles).toMatch(/data-tone='neutral'[^}]+bg-surface-variant text-on-surface-variant/);
  });

  it('uses an explicit icon for a neutral badge and overrides the tone icon', () => {
    const { host, root, update } = render();
    host.icon.set('info');
    update();
    const path = find(root, 'bx-icon path').getAttribute('d');
    host.tone.set('error');
    update();
    expect(find(root, 'bx-icon path').getAttribute('d')).toBe(path);
    host.icon.set(undefined);
    update();
    expect(find(root, 'bx-icon path').getAttribute('d')).not.toBe(path);
    host.icon.set(null);
    update();
    expect(root.querySelector('bx-icon')).toBeNull();
    expect(root.textContent?.trim()).toBe('Failed');
  });

  it('is not interactive', () => {
    const { root } = render();

    expect(root.querySelector('button, a, [tabindex]')).toBeNull();
  });
});
