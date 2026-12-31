import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';

import { Card, type CardVariant } from './card';

@Component({
  imports: [Card],
  template: `<bx-card heading="Opening hours" [level]="level()" [variant]="variant()" [icon]="icon()">
      Monday to Friday
      @if (actions()) {
      <button actions type="button">Book</button>
      }
    </bx-card>
    <bx-card heading="Contact">Phone</bx-card>
    <bx-card heading="Status"><p meta>As of 10:17</p>Up</bx-card>`,
})
class Host {
  public readonly level = signal<2 | 3 | 4 | 5 | 6>(3);
  public readonly variant = signal<CardVariant>('outlined');
  public readonly actions = signal(true);
  public readonly icon = signal<'info' | undefined>(undefined);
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

describe('Card', () => {
  it('shows an optional decorative icon without changing the card name', () => {
    const { host, root, update } = render();

    expect(root.querySelector('.heading bx-icon')).toBeNull();
    host.icon.set('info');
    update();
    expect(find(root, '.heading bx-icon svg').getAttribute('aria-hidden')).toBe('true');
    expect(find(root, '.heading').textContent?.trim()).toBe('Opening hours');
  });

  it('is an article named by its heading', () => {
    const { root } = render();
    const [first] = Array.from(root.querySelectorAll('article'));
    const heading = find(root, '.heading');

    expect(first?.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(heading.getAttribute('role')).toBe('heading');
    expect(heading.textContent?.trim()).toBe('Opening hours');
  });

  it('gives each card its own heading id, so every card has its own name', () => {
    const { root } = render();
    const ids = Array.from(root.querySelectorAll('.heading')).map(heading => heading.id);

    expect(new Set(ids).size).toBe(3);
  });

  it('sets the heading level the page asks for', () => {
    const { host, root, update } = render();

    expect(find(root, '.heading').getAttribute('aria-level')).toBe('3');
    host.level.set(5);
    update();
    expect(find(root, '.heading').getAttribute('aria-level')).toBe('5');
  });

  it('shows the content and puts the actions after it', () => {
    const { root } = render();
    const body = find(root, '.body');
    const actions = find(root, '.actions');

    expect(body.textContent).toContain('Monday to Friday');
    expect(find(actions, 'button').textContent).toBe('Book');
    expect(body.compareDocumentPosition(actions)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('leaves the actions area empty (hidden by its :empty rule) when a card has no actions', () => {
    const { host, root, update } = render();

    host.actions.set(false);
    update();

    expect(find(root, '.actions').children).toHaveLength(0);
    expect(root.querySelectorAll('.actions')[1]?.children).toHaveLength(0);
  });

  it('carries the variant on the host', () => {
    const { host, root, update } = render();

    host.variant.set('filled');
    update();

    expect(find(root, 'bx-card').getAttribute('data-variant')).toBe('filled');
  });

  it('puts the meta slot into the header beside the heading, and leaves it out when empty', () => {
    const { root } = render();
    const [, contact, status] = Array.from(root.querySelectorAll('bx-card'));

    expect(status?.querySelector('.header .meta')?.textContent).toBe('As of 10:17');
    expect(status?.querySelector('.body')?.textContent?.trim()).toBe('Up');
    expect(contact?.querySelector('.header .meta')?.childElementCount).toBe(0);
  });
});
