import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';
import { replay } from '../../testing/replay';

import { Menu } from './menu';

@Component({
  imports: [Menu],
  template: `<bx-menu
      label="Actions"
      [items]="items"
      [(open)]="open"
      (chosen)="chosen.push($event)"
    />
    <button id="after" type="button">After</button>`,
})
class Host {
  public readonly items = [
    { id: 'rename', label: 'Rename' },
    { id: 'duplicate', label: 'Duplicate' },
    { id: 'delete', label: 'Delete' },
  ];
  public readonly open = signal(false);
  public readonly chosen: string[] = [];
}

async function render(): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement }> {
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();
  await fixture.whenStable();
  document.body.append(fixture.nativeElement as HTMLElement);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

const trigger = (root: HTMLElement): HTMLButtonElement =>
  find<HTMLButtonElement>(root, 'button.trigger');
const entries = (root: HTMLElement): HTMLButtonElement[] =>
  Array.from(root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));

async function key(
  fixture: ComponentFixture<Host>,
  element: Element | null,
  name: string,
): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });

  element?.dispatchEvent(event);
  await fixture.whenStable();
  fixture.detectChanges();
  await fixture.whenStable();

  return event;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('Menu', () => {
  it('opens on a replayed arrow key', async () => {
    const { fixture, root } = await render();
    replay(trigger(root), new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(entries(root)[0]);
  });

  it('is a button that announces a menu, with a named menu of menu items', async () => {
    const { root } = await render();
    const menu = find(root, '[role="menu"]');

    expect(trigger(root).getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');
    expect(trigger(root).getAttribute('aria-controls')).toBe(menu.id);
    expect(menu.getAttribute('aria-labelledby')).toBe(trigger(root).id);
    expect(menu.hidden).toBe(true);
    expect(entries(root).map(entry => entry.textContent.trim())).toEqual([
      'Rename',
      'Duplicate',
      'Delete',
    ]);
    expect(Array.from(root.querySelectorAll('li')).every(item => item.role === 'none')).toBe(true);
  });

  it('opens with a click and moves focus to the first item; only the focused item is a tab stop', async () => {
    const { fixture, root } = await render();

    trigger(root).click();
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(trigger(root).getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(entries(root)[0]);
    expect(entries(root).map(entry => entry.tabIndex)).toEqual([-1, -1, -1]);
  });

  it('opens with the Down arrow at the first item and with the Up arrow at the last item', async () => {
    const { fixture, root } = await render();

    expect((await key(fixture, trigger(root), 'ArrowDown')).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(entries(root)[0]);

    await key(fixture, document.activeElement, 'Escape');
    await key(fixture, trigger(root), 'ArrowUp');

    expect(document.activeElement).toBe(entries(root)[2]);
  });

  it('moves with the arrow keys and wraps around at both ends', async () => {
    const { fixture, root } = await render();
    const [first, second, third] = entries(root);

    await key(fixture, trigger(root), 'ArrowDown');
    await key(fixture, document.activeElement, 'ArrowDown');

    expect(document.activeElement).toBe(second);

    await key(fixture, document.activeElement, 'ArrowDown');
    await key(fixture, document.activeElement, 'ArrowDown');

    expect(document.activeElement).toBe(first);

    await key(fixture, document.activeElement, 'ArrowUp');

    expect(document.activeElement).toBe(third);
  });

  it('jumps to the first and last item with Home and End', async () => {
    const { fixture, root } = await render();
    const [first, , third] = entries(root);

    await key(fixture, trigger(root), 'ArrowDown');
    await key(fixture, document.activeElement, 'End');

    expect(document.activeElement).toBe(third);

    await key(fixture, document.activeElement, 'Home');

    expect(document.activeElement).toBe(first);
  });

  it('closes with Escape and returns focus to the button', async () => {
    const { fixture, root } = await render();

    await key(fixture, trigger(root), 'ArrowDown');
    await key(fixture, document.activeElement, 'Escape');

    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');
    expect(find(root, '[role="menu"]').hidden).toBe(true);
    expect(document.activeElement).toBe(trigger(root));
  });

  it('closes with Tab and lets the focus move on', async () => {
    const { fixture, root } = await render();

    await key(fixture, trigger(root), 'ArrowDown');
    const event = await key(fixture, document.activeElement, 'Tab');

    expect(event.defaultPrevented).toBe(false);
    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');
  });

  it('runs an item with a click, reports its id, closes and returns focus to the button', async () => {
    const { fixture, root } = await render();

    await key(fixture, trigger(root), 'ArrowDown');
    entries(root)[1]?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.componentInstance.chosen).toEqual(['duplicate']);
    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger(root));
  });

  it('closes when a click lands outside, and when focus moves to an element outside', async () => {
    const { fixture, root } = await render();

    await key(fixture, trigger(root), 'ArrowDown');
    document.body.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');

    await key(fixture, trigger(root), 'ArrowDown');
    entries(root)[0]?.dispatchEvent(
      new FocusEvent('focusout', { bubbles: true, relatedTarget: find(root, '#after') }),
    );
    await fixture.whenStable();
    fixture.detectChanges();

    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');
  });

  it('can be shown open from the outside (the style guide does)', async () => {
    const { fixture, root } = await render();

    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(trigger(root).getAttribute('aria-expanded')).toBe('true');
    expect(find(root, '[role="menu"]').hidden).toBe(false);
  });
});
