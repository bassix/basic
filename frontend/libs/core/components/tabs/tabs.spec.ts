import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';
import { replay } from '../../testing/replay';

import { Tab } from './tab';
import { Tabs } from './tabs';

/** The panels of a list with status views or of an editor: only the selected one has a content. */
@Component({
  imports: [Tab, Tabs],
  template: `<bx-tabs label="Languages" [selected]="shown().indexOf(view())">
      @for (name of shown(); track name) {
        <bx-tab [label]="name">
          @if (name === view()) {
            <input [attr.aria-label]="name" />
          }
        </bx-tab>
      }
    </bx-tabs>
    <button type="button" id="beside">Save</button>`,
})
class Views {
  public readonly shown = signal(['All', 'Active', 'Trash']);
  public readonly view = signal('All');
}

@Component({
  imports: [Tab, Tabs],
  template: `<bx-tabs label="Delivery" [(selected)]="selected" [variant]="variant()">
    <bx-tab label="Overview">Overview text</bx-tab>
    <bx-tab label="Details" [badge]="badge()">Details text</bx-tab>
    <bx-tab label="Reviews"><button type="button">Write</button></bx-tab>
  </bx-tabs>`,
})
class Host {
  public readonly selected = signal(0);
  public readonly variant = signal<'default' | 'pill'>('default');
  public readonly badge = signal<string | number | undefined>(undefined);
}

async function render(): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement }> {
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  document.body.append(fixture.nativeElement as HTMLElement);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

const tabs = (root: HTMLElement): HTMLButtonElement[] =>
  Array.from(root.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
const panels = (root: HTMLElement): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>('bx-tab'));

async function press(
  fixture: ComponentFixture<Host>,
  element: HTMLElement,
  key: string,
): Promise<void> {
  element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  await fixture.whenStable();
  fixture.detectChanges();
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('Tabs', () => {
  it('keeps keyboard access when an external filter clears the selection', async () => {
    const { fixture, root } = await render();
    fixture.componentInstance.selected.set(-1);
    fixture.detectChanges();
    expect(root.querySelector('[aria-selected=true]')).toBeNull();
    const first = find<HTMLButtonElement>(root, '[role=tab]');
    expect(first.tabIndex).toBe(0);
    await press(fixture, first, 'ArrowLeft');
    expect(fixture.componentInstance.selected()).toBe(2);
  });

  it('selects the next tab on a replayed arrow key', async () => {
    const { fixture, root } = await render();
    replay(tabs(root)[0], new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(tabs(root)[1]?.getAttribute('aria-selected')).toBe('true');
  });

  it('reveals externally selected pills and fades only the clipped edges of a 390px viewport', async () => {
    const { fixture, root } = await render();
    const list = find(root, '.list');
    fixture.componentInstance.variant.set('pill');
    Object.defineProperties(list, {
      clientWidth: { configurable: true, value: 342 },
      scrollWidth: { configurable: true, value: 510 },
    });
    jest.spyOn(list, 'getBoundingClientRect').mockImplementation(() => new DOMRect(24, 0, 342, 44));
    tabs(root).forEach((tab, index) => {
      jest
        .spyOn(tab, 'getBoundingClientRect')
        .mockImplementation(() => new DOMRect(24 + index * 170 - list.scrollLeft, 0, 170, 44));
    });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(list.classList.contains('overflow-start')).toBe(false);
    expect(list.classList.contains('overflow-end')).toBe(true);

    list.scrollLeft = 84;
    list.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    expect(list.classList.contains('overflow-start')).toBe(true);
    expect(list.classList.contains('overflow-end')).toBe(true);

    fixture.componentInstance.selected.set(2);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(list.scrollLeft).toBe(168);
    expect(list.classList.contains('overflow-start')).toBe(true);
    expect(list.classList.contains('overflow-end')).toBe(false);

    fixture.componentInstance.selected.set(0);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(list.scrollLeft).toBe(0);
    expect(list.classList.contains('overflow-start')).toBe(false);
    expect(list.classList.contains('overflow-end')).toBe(true);
  });

  it('includes numeric zero and short text badges in the accessible name, after the label', async () => {
    const { fixture, root } = await render();
    const details = tabs(root)[1];

    expect(details?.getAttribute('aria-label')).toBeNull();
    for (const badge of [0, 'New']) {
      fixture.componentInstance.badge.set(badge);
      fixture.detectChanges();

      expect(details?.querySelector('.badge')?.textContent?.trim()).toBe(String(badge));
      expect(details?.getAttribute('aria-label')).toBe(`Details ${badge}`);
      expect(details?.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
      expect(panels(root)[1]?.querySelector('.fallback')?.textContent?.trim()).toBe(
        `Details ${badge}`,
      );
    }
  });

  it('opts into pills while preserving selection and the readable fallback', async () => {
    const { fixture, root } = await render();
    const host = find(root, 'bx-tabs');
    expect(host.getAttribute('data-variant')).toBeNull();
    fixture.componentInstance.variant.set('pill');
    fixture.detectChanges();
    expect(host.getAttribute('data-variant')).toBe('pill');
    expect(find(root, '.list').classList.contains('bx-needs-js')).toBe(true);
    expect(
      panels(root).map(panel => panel.querySelector('.bx-no-js')?.textContent?.trim()),
    ).toEqual(['Overview', 'Details', 'Reviews']);
    expect(panels(root).some(panel => panel.hasAttribute('hidden'))).toBe(false);
  });
  it('has a named tab list with one tab per panel', async () => {
    const { root } = await render();
    const list = find(root, '[role="tablist"]');

    expect(list.getAttribute('aria-label')).toBe('Delivery');
    expect(tabs(root).map(tab => tab.textContent.trim())).toEqual([
      'Overview',
      'Details',
      'Reviews',
    ]);
    expect(panels(root).map(panel => panel.getAttribute('role'))).toEqual([
      'tabpanel',
      'tabpanel',
      'tabpanel',
    ]);
  });

  it('connects each tab and its panel in both directions', async () => {
    const { root } = await render();

    tabs(root).forEach((tab, index) => {
      const panel = panels(root)[index];

      expect(tab.getAttribute('aria-controls')).toBe(panel?.id);
      expect(panel?.getAttribute('aria-labelledby')).toBe(tab.id);
    });
  });

  it('selects the first tab: aria-selected, one tab stop and only its panel shown', async () => {
    const { root } = await render();

    expect(tabs(root).map(tab => tab.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    expect(tabs(root).map(tab => tab.tabIndex)).toEqual([0, -1, -1]);
    expect(panels(root).map(panel => panel.classList.contains('inactive'))).toEqual([
      false,
      true,
      true,
    ]);
  });

  it('moves to the next and previous tab with the arrow keys, wrapping around, and selects it at once', async () => {
    const { fixture, root } = await render();
    const [first, second, third] = tabs(root);

    await press(fixture, first as HTMLElement, 'ArrowRight');

    expect(document.activeElement).toBe(second);
    expect(second?.getAttribute('aria-selected')).toBe('true');
    expect(panels(root).map(panel => panel.classList.contains('inactive'))).toEqual([
      true,
      false,
      true,
    ]);
    expect(tabs(root).map(tab => tab.tabIndex)).toEqual([-1, 0, -1]);

    await press(fixture, second as HTMLElement, 'ArrowLeft');
    await press(fixture, first as HTMLElement, 'ArrowLeft');

    expect(document.activeElement).toBe(third);
    expect(third?.getAttribute('aria-selected')).toBe('true');

    await press(fixture, third as HTMLElement, 'ArrowRight');

    expect(document.activeElement).toBe(first);
    expect(fixture.componentInstance.selected()).toBe(0);
  });

  it('jumps to the first and last tab with Home and End', async () => {
    const { fixture, root } = await render();
    const [first, second, third] = tabs(root);

    await press(fixture, first as HTMLElement, 'End');

    expect(document.activeElement).toBe(third);
    expect(fixture.componentInstance.selected()).toBe(2);

    await press(fixture, third as HTMLElement, 'Home');

    expect(document.activeElement).toBe(first);
    expect(second?.getAttribute('aria-selected')).toBe('false');
  });

  it('leaves other keys alone', async () => {
    const { fixture, root } = await render();
    const event = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true });

    tabs(root)[0]?.dispatchEvent(event);
    fixture.detectChanges();

    expect(event.defaultPrevented).toBe(false);
    expect(fixture.componentInstance.selected()).toBe(0);
  });

  it.each([
    ['default', 'ArrowLeft'],
    ['default', 'ArrowRight'],
    ['default', 'Home'],
    ['default', 'End'],
    ['pill', 'ArrowLeft'],
    ['pill', 'ArrowRight'],
    ['pill', 'Home'],
    ['pill', 'End'],
  ] as const)(
    'leaves %s %s inside the third panel to the panel, without moving selection or focus',
    async (variant, key) => {
      const { fixture, root } = await render();

      fixture.componentInstance.variant.set(variant);
      fixture.componentInstance.selected.set(2);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const third = panels(root)[2];
      if (third === undefined) {
        throw new Error('Expected a third tab panel');
      }
      const button = find<HTMLButtonElement>(third, 'button');
      button.focus();

      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      button.dispatchEvent(event);
      await fixture.whenStable();
      fixture.detectChanges();

      expect(event.defaultPrevented).toBe(false);
      expect(fixture.componentInstance.selected()).toBe(2);
      expect(document.activeElement).toBe(button);
      expect(tabs(root).map(tab => tab.tabIndex)).toEqual([-1, -1, 0]);
      expect(panels(root).map(panel => panel.classList.contains('inactive'))).toEqual([
        true,
        true,
        false,
      ]);
    },
  );

  it('selects a tab by click and reports it to the parent', async () => {
    const { fixture, root } = await render();

    tabs(root)[2]?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.componentInstance.selected()).toBe(2);
    expect(panels(root).map(panel => panel.classList.contains('inactive'))).toEqual([
      true,
      true,
      false,
    ]);
  });

  describe('when the panel with the focus goes', () => {
    async function open(): Promise<{
      root: HTMLElement;
      show: (view: string, shown?: string[]) => Promise<void>;
    }> {
      const fixture = TestBed.createComponent(Views);
      const root = fixture.nativeElement as HTMLElement;
      document.body.append(root);
      await fixture.whenStable();
      return {
        root,
        show: async (view, shown) => {
          if (shown) fixture.componentInstance.shown.set(shown);
          fixture.componentInstance.view.set(view);
          await fixture.whenStable();
        },
      };
    }
    const selected = (root: HTMLElement): HTMLElement => find(root, '[aria-selected=true]');

    it('gives the focus to the selected tab when another panel takes its place', async () => {
      const { root, show } = await open();
      find(root, 'input').focus();
      await show('Trash');
      expect(document.activeElement).toBe(selected(root));
      expect(document.activeElement?.textContent?.trim()).toBe('Trash');
    });

    it('does so when the tab leaves together with its panel', async () => {
      const { root, show } = await open();
      await show('Trash');
      find(root, 'input').focus();
      await show('Active', ['All', 'Active']);
      expect(document.activeElement).toBe(selected(root));
    });

    it('does so when the panel only disappears from sight', async () => {
      const { fixture, root } = await render();
      fixture.componentInstance.selected.set(2);
      await fixture.whenStable();
      find(root, 'bx-tab button').focus();
      fixture.componentInstance.selected.set(0);
      await fixture.whenStable();
      expect(document.activeElement).toBe(tabs(root)[0]);
    });

    it('stays in a panel that only moves to another place', async () => {
      const { root, show } = await open();
      await show('Trash');
      const field = find(root, 'input');
      field.focus();
      await show('Trash', ['All', 'Trash']);
      expect(document.activeElement).toBe(field);
    });

    it('leaves a focus alone that is on a tab or outside', async () => {
      const { root, show } = await open();
      for (const place of [tabs(root)[1], find(root, '#beside')]) {
        find(root, 'input').focus();
        place?.focus();
        await show('Trash');
        expect(document.activeElement).toBe(place);
        await show('All');
        expect(document.activeElement).toBe(place);
      }
    });

    it('takes no focus after a click beside everything', async () => {
      const { root, show } = await open();
      const field = find(root, 'input');
      field.focus();
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      field.blur();
      await new Promise(resolve => setTimeout(resolve));
      await show('Trash');
      expect(document.activeElement).toBe(document.body);
    });
  });

  it('makes a panel reachable by Tab, so a panel without a control can be scrolled', async () => {
    const { root } = await render();

    expect(panels(root).every(panel => panel.tabIndex === 0)).toBe(true);
  });
});
