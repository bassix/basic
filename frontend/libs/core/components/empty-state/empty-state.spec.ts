import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';

import { EmptyState } from './empty-state';

@Component({
  imports: [EmptyState],
  template: `<bx-empty-state heading="No messages yet" [level]="level()" [icon]="icon()">
    Messages appear here.
    <button actions type="button">Write a message</button>
  </bx-empty-state>`,
})
class Host {
  public readonly level = signal<2 | 3 | 4 | 5 | 6>(3);
  public readonly icon = signal<'inbox' | 'search'>('inbox');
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

describe('EmptyState', () => {
  it('says what is empty in a heading of the level the page asks for, then explains and offers the next step', () => {
    const { host, root, update } = render();

    expect(find(root, '.heading').textContent).toBe('No messages yet');
    expect(find(root, '.heading').getAttribute('role')).toBe('heading');
    expect(find(root, '.heading').getAttribute('aria-level')).toBe('3');
    expect(find(root, '.text').textContent).toContain('Messages appear here.');
    expect(find(root, '.actions button').textContent).toBe('Write a message');

    host.level.set(4);
    update();
    expect(find(root, '.heading').getAttribute('aria-level')).toBe('4');
  });

  it('has a decorative icon that can be exchanged', () => {
    const { host, root, update } = render();
    const before = find(root, 'svg path').getAttribute('d');

    expect(find(root, 'svg').getAttribute('aria-hidden')).toBe('true');
    host.icon.set('search');
    update();
    expect(find(root, 'svg path').getAttribute('d')).not.toBe(before);
  });

  it('is not a live region: it replaces content and is read when the visitor reaches it', () => {
    const { root } = render();

    expect(root.querySelector('[role="alert"], [role="status"], [aria-live]')).toBeNull();
  });
});
