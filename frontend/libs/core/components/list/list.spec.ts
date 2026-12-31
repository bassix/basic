import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';

import { List, type ListItem } from './list';

@Component({
  imports: [List],
  template: `<bx-list [items]="items()" [ordered]="ordered()" [label]="label()" />`,
})
class Host {
  public readonly items = signal<readonly ListItem[]>([
    { title: 'Welcome', text: 'First steps', icon: 'info', meta: '25.10.2026' },
    { title: 'Backup finished' },
  ]);
  public readonly ordered = signal(false);
  public readonly label = signal<string | undefined>('Latest messages');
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

describe('List', () => {
  it('is a real list with a name and one list item per row', () => {
    const { root } = render();
    const list = find(root, 'ul');

    expect(list.getAttribute('role')).toBe('list');
    expect(list.getAttribute('aria-label')).toBe('Latest messages');
    expect(list.querySelectorAll(':scope > li')).toHaveLength(2);
  });

  it('shows title, second line and meta text of a row, and only what a row has', () => {
    const { root } = render();
    const [first, second] = Array.from(root.querySelectorAll('li'));

    expect(first?.querySelector('.title')?.textContent).toBe('Welcome');
    expect(first?.querySelector('.text')?.textContent).toBe('First steps');
    expect(first?.querySelector('.meta')?.textContent).toBe('25.10.2026');
    expect(first?.querySelector('bx-icon svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(second?.querySelector('.text, .meta, bx-icon')).toBeNull();
  });

  it('becomes an ordered list and leaves the label out when there is none', () => {
    const { host, root, update } = render();

    host.ordered.set(true);
    host.label.set(undefined);
    update();
    const list = find(root, 'ol');

    expect(root.querySelector('ul')).toBeNull();
    expect(list.getAttribute('role')).toBe('list');
    expect(list.hasAttribute('aria-label')).toBe(false);
    expect(list.querySelectorAll(':scope > li')).toHaveLength(2);
  });

  it('follows the items', () => {
    const { host, root, update } = render();

    host.items.set([{ title: 'One' }]);
    update();

    expect(root.querySelectorAll('li')).toHaveLength(1);
  });
});
