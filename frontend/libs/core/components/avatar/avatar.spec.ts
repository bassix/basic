import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import pairs from '../../../../../design/contrast-pairs.json';
import { find } from '../../testing/dom';

import { Avatar, type AvatarSize } from './avatar';

@Component({
  imports: [Avatar],
  template: `<bx-avatar [name]="name()" [src]="src()" [size]="size()" />`,
})
class Host {
  public readonly name = signal('Ada Lovelace');
  public readonly src = signal<string | undefined>(undefined);
  public readonly size = signal<AvatarSize>('md');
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

describe('Avatar', () => {
  it('uses a checked text contrast pair for account menu initials', () => {
    const style = readFileSync(join(__dirname, 'avatar.scss'), 'utf8');
    expect(style).toMatch(
      /:host\(\[menu-trigger\]\)\s+\.initials\s*\{\s*@apply bg-primary text-on-primary;/,
    );
    expect(pairs).toContainEqual(
      expect.objectContaining({
        foreground: 'on-primary',
        background: 'primary',
        minRatio: 4.5,
        kind: 'text',
      }),
    );
  });

  it('shows the initials as an image named after the person when there is no picture', () => {
    const { root } = render();
    const initials = find(root, '[role="img"]');

    expect(initials.getAttribute('aria-label')).toBe('Ada Lovelace');
    expect(find(initials, 'span').textContent).toBe('AL');
    expect(find(initials, 'span').getAttribute('aria-hidden')).toBe('true');
    expect(root.querySelector('img')).toBeNull();
  });

  it.each([
    ['Ada Lovelace', 'AL'],
    ['Linus', 'L'],
    ['grace   brewster murray hopper', 'GH'],
    ['  élodie  ', 'É'],
    ['', ''],
  ])('writes the initials of "%s" as "%s"', (name, initials) => {
    const { host, root, update } = render();

    host.name.set(name);
    update();

    expect(find(root, '[role="img"] span').textContent).toBe(initials);
  });

  it('shows the picture with the name as alt text', () => {
    const { host, root, update } = render();

    host.src.set('/avatars/ada.png');
    update();
    const image = find<HTMLImageElement>(root, 'img');

    expect(image.getAttribute('src')).toBe('/avatars/ada.png');
    expect(image.alt).toBe('Ada Lovelace');
    expect(root.querySelector('[role="img"]')).toBeNull();
  });

  it('falls back to the initials when the picture fails to load, and tries a new address again', () => {
    const { host, root, update } = render();

    host.src.set('/avatars/missing.png');
    update();
    find(root, 'img').dispatchEvent(new Event('error'));
    update();

    expect(root.querySelector('img')).toBeNull();
    expect(find(root, '[role="img"]').getAttribute('aria-label')).toBe('Ada Lovelace');

    host.src.set('/avatars/ada.png');
    update();
    expect(find(root, 'img').getAttribute('src')).toBe('/avatars/ada.png');
  });

  it('shows the initials for an empty address', () => {
    const { host, root, update } = render();

    host.src.set('');
    update();

    expect(root.querySelector('img')).toBeNull();
  });

  it('carries the size on the host', () => {
    const { host, root, update } = render();

    host.size.set('lg');
    update();

    expect(find(root, 'bx-avatar').getAttribute('data-size')).toBe('lg');
  });
});
