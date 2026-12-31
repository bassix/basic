import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';
import { replay } from '../../testing/replay';

import { MenuButton } from './menu-button';
import { MenuRadio } from './menu-radio';

@Component({
  imports: [MenuButton, MenuRadio],
  template: `<bx-menu-button label="Language" icon="language" text="EN" align="end"
      [placement]="placement" [triggerTabIndex]="tabIndex()">
      <a bxMenuRadio href="#en" [checked]="false" (click)="$event.preventDefault(); picked.push('en')">English</a>
      <a bxMenuRadio href="#de" [checked]="true" (click)="$event.preventDefault(); picked.push('de')">Deutsch</a>
      <button bxMenuRadio type="button" (click)="picked.push('fr'); handoff && dialogTarget.focus()">Français</button>
    </bx-menu-button>
    <button id="after" type="button">After</button>
    <div role="dialog" aria-label="Rename"><input #dialogTarget aria-label="Name" /></div>`,
})
class Host {
  public readonly picked: string[] = [];
  public placement: 'below' | 'auto' = 'below';
  public readonly tabIndex = signal(0);
  public handoff = false;
}

@Component({
  imports: [MenuButton, MenuRadio],
  template: `<bx-menu-button label="Users" icon="group" [(open)]="open" [placement]="placement()">
      <button bxMenuRadio type="button">Everyone</button>
    </bx-menu-button>`,
})
class BoundHost {
  public readonly open = signal(false);
  public readonly placement = signal<'below' | 'above' | 'auto'>('auto');
}

async function render(
  placement: 'below' | 'auto' = 'below',
): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement }> {
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.placement = placement;

  fixture.detectChanges();
  await fixture.whenStable();
  document.body.append(fixture.nativeElement as HTMLElement);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

async function renderBound(): Promise<{ fixture: ComponentFixture<BoundHost>; root: HTMLElement }> {
  const fixture = TestBed.createComponent(BoundHost);

  fixture.detectChanges();
  await fixture.whenStable();
  document.body.append(fixture.nativeElement as HTMLElement);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

const trigger = (root: HTMLElement): HTMLButtonElement =>
  find<HTMLButtonElement>(root, 'button.trigger');
const items = (root: HTMLElement): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  await fixture.whenStable();
  fixture.detectChanges();
  await fixture.whenStable();
}

async function key(
  fixture: ComponentFixture<Host>,
  element: Element | null,
  name: string,
): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });

  element?.dispatchEvent(event);
  await settle(fixture);

  return event;
}

afterEach(() => {
  jest.restoreAllMocks();
  document.body.replaceChildren();
});

describe('MenuButton', () => {
  it.each([
    { y: 100, right: 300, height: 120, top: '140px', left: '76px' },
    { y: 340, right: 340, height: 120, top: '220px', left: '80px' },
    { y: 90, right: 100, height: 500, top: '80px', left: '16px' },
  ])(
    'auto fits viewport gutters and the header, flipping when needed: $y/$height',
    async geometry => {
      const { fixture, root } = await render('auto');
      const list = find(root, '[role="menu"]');
      jest.replaceProperty(window, 'innerWidth', 320);
      jest.replaceProperty(window, 'innerHeight', 400);
      jest
        .spyOn(window, 'getComputedStyle')
        .mockReturnValue({ top: '80px', left: '16px' } as CSSStyleDeclaration);
      jest.spyOn(trigger(root), 'getBoundingClientRect').mockReturnValue({
        top: geometry.y,
        bottom: geometry.y + 40,
        right: geometry.right,
        left: geometry.right - 40,
      } as DOMRect);
      jest
        .spyOn(list, 'getBoundingClientRect')
        .mockReturnValue({ width: 224, height: geometry.height } as DOMRect);
      trigger(root).click();
      await settle(fixture);
      expect(list.getAttribute('popover')).toBe('manual');
      expect(list.style.top).toBe(geometry.top);
      expect(list.style.left).toBe(geometry.left);
      expect(list.style.maxWidth).toBe('288px');
      expect(Number.parseFloat(list.style.maxHeight)).toBeLessThanOrEqual(304);
      fixture.destroy();
    },
  );

  it('keeps auto menu keyboard, containment and dialog focus behavior with a roving trigger', async () => {
    const { fixture, root } = await render('auto');
    expect(trigger(root).tabIndex).toBe(0);
    fixture.componentInstance.tabIndex.set(-1);
    await settle(fixture);
    expect(trigger(root).tabIndex).toBe(-1);
    await key(fixture, trigger(root), 'ArrowDown');
    expect(document.activeElement).toBe(items(root)[1]);
    await key(fixture, document.activeElement, 'End');
    expect(document.activeElement).toBe(items(root)[2]);
    await key(fixture, document.activeElement, 'ArrowDown');
    expect(document.activeElement).toBe(items(root)[0]);
    await key(fixture, document.activeElement, 'End');
    await key(fixture, document.activeElement, 'Home');
    expect(document.activeElement).toBe(items(root)[0]);
    find(root, '[role="menu"]').click();
    await settle(fixture);
    expect(trigger(root).getAttribute('aria-expanded')).toBe('true');
    await key(fixture, document.activeElement, 'Escape');
    expect(document.activeElement).toBe(trigger(root));
    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');
    await key(fixture, trigger(root), 'ArrowUp');
    expect((await key(fixture, document.activeElement, 'Tab')).defaultPrevented).toBe(false);
    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');
    await key(fixture, trigger(root), 'ArrowDown');
    await key(fixture, items(root)[0] ?? null, ' ');
    expect(fixture.componentInstance.picked).toEqual(['en']);
    fixture.componentInstance.handoff = true;
    fixture.changeDetectorRef.markForCheck();
    await key(fixture, trigger(root), 'ArrowUp');
    items(root)[2]?.click();
    await settle(fixture);
    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(find(root, '[role="dialog"] input'));
    fixture.destroy();
  });

  it('moves the open layer along when its button moves, as in a list that loses an entry above', async () => {
    const { fixture, root } = await render('auto');
    const list = find(root, '[role="menu"]');
    const show = jest.fn();
    Object.defineProperties(list, {
      showPopover: { value: show },
      matches: {
        value: (selector: string) =>
          selector === ':popover-open' || Element.prototype.matches.call(list, selector),
      },
    });
    const place = (top: number): void => {
      jest
        .spyOn(trigger(root), 'getBoundingClientRect')
        .mockReturnValue({ top, bottom: top + 40, right: 300, left: 260 } as DOMRect);
    };
    place(300);
    await key(fixture, trigger(root), 'ArrowDown');
    expect(list.style.top).toBe('340px');
    const focused = document.activeElement;
    place(240);
    fixture.componentRef.changeDetectorRef.markForCheck(); // something on the page is drawn again
    await settle(fixture);
    expect(list.style.top).toBe('280px');
    expect(document.activeElement).toBe(focused);
    expect(show).toHaveBeenCalledTimes(1);
    fixture.destroy();
  });

  it('closes auto on outside click, outside focus, ancestor scroll and resize and cleans up on destroy', async () => {
    const { fixture, root } = await render('auto');
    const list = find(root, '[role="menu"]');
    const show = jest.fn();
    const hide = jest.fn();
    Object.defineProperties(list, { showPopover: { value: show }, hidePopover: { value: hide } });
    const removeScroll = jest.spyOn(document, 'removeEventListener');
    const removeResize = jest.spyOn(window, 'removeEventListener');
    for (const dismiss of [
      () => document.body.click(),
      () => find(root, '#after').focus(),
      () => root.dispatchEvent(new Event('scroll')),
      () => window.dispatchEvent(new Event('resize')),
    ]) {
      await key(fixture, trigger(root), 'ArrowDown');
      find(root, '[role="menu"]').dispatchEvent(new Event('scroll'));
      await settle(fixture);
      expect(trigger(root).getAttribute('aria-expanded')).toBe('true');
      dismiss();
      await settle(fixture);
      expect(trigger(root).getAttribute('aria-expanded')).toBe('false');
      expect(list.style.top).toBe('');
      expect(list.style.maxWidth).toBe('');
    }
    await key(fixture, trigger(root), 'ArrowDown');
    fixture.destroy();
    expect(removeScroll.mock.calls.filter(([name]) => name === 'scroll')).toHaveLength(5);
    expect(removeResize.mock.calls.filter(([name]) => name === 'resize')).toHaveLength(5);
    expect(show).toHaveBeenCalledTimes(5);
    expect(hide).toHaveBeenCalledTimes(5);
  });

  it('is a button that announces a menu; the label names it and the text is visible', async () => {
    const { root } = await render();
    const menu = find(root, '[role="menu"]');

    expect(trigger(root).getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');
    expect(trigger(root).getAttribute('aria-controls')).toBe(menu.id);
    expect(menu.getAttribute('aria-labelledby')).toBe(trigger(root).id);
    expect(menu.hidden).toBe(true);
    expect(find(root, '.label').textContent).toBe('Language');
    expect(find(root, '.text').textContent).toBe('EN');
    expect(find(root, '.text').hasAttribute('aria-hidden')).toBe(false);
    expect(menu.classList.contains('end')).toBe(true);
    // opens below the button unless placed above (the page footer)
    expect(menu.classList.contains('above')).toBe(false);
  });

  it.each(['Manage', 'Manage posts'])('announces "%s" once while keeping Manage visible', label => {
    const fixture = TestBed.createComponent(MenuButton);
    fixture.componentRef.setInput('label', label);
    fixture.componentRef.setInput('icon', 'more_vert');
    fixture.componentRef.setInput('text', 'Manage');
    fixture.detectChanges();

    const button = trigger(fixture.nativeElement as HTMLElement);
    expect(find(button, '.label').textContent).toBe(label);
    expect(find(button, '.text').textContent).toBe('Manage');
    expect(find(button, '.text').getAttribute('aria-hidden')).toBe('true');
  });

  it('opens above the button with placement "above"', () => {
    const fixture = TestBed.createComponent(MenuButton);

    fixture.componentRef.setInput('label', 'Appearance');
    fixture.componentRef.setInput('icon', 'palette');
    fixture.componentRef.setInput('placement', 'above');
    fixture.detectChanges();

    expect(
      find(fixture.nativeElement as HTMLElement, '[role="menu"]').classList.contains('above'),
    ).toBe(true);
  });

  it('in a phone toolbar keeps the text in the button (its name) and marks the touch target only on request', () => {
    const fixture = TestBed.createComponent(MenuButton);
    const host = fixture.nativeElement as HTMLElement;

    fixture.componentRef.setInput('label', 'Account');
    fixture.componentRef.setInput('icon', 'account_circle');
    fixture.componentRef.setInput('text', 'A long name');
    fixture.detectChanges();

    expect(host.classList.contains('compact')).toBe(false);
    expect(host.classList.contains('touch')).toBe(false);

    fixture.componentRef.setInput('compact', true);
    fixture.componentRef.setInput('touch', true);
    fixture.detectChanges();

    expect(host.classList.contains('compact')).toBe(true);
    expect(host.classList.contains('touch')).toBe(true);
    expect(find(host, 'button.trigger').textContent).toContain('A long name');
  });

  it('has radio items that are not in the Tab order and carry aria-checked', async () => {
    const { root } = await render();

    expect(items(root).map(item => item.getAttribute('aria-checked'))).toEqual([
      'false',
      'true',
      'false',
    ]);
    expect(items(root).map(item => item.tabIndex)).toEqual([-1, -1, -1]);
  });

  it('opens with a click and focuses the chosen item', async () => {
    const { fixture, root } = await render();

    trigger(root).click();
    await settle(fixture);

    expect(trigger(root).getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(items(root)[1]);
  });

  it('opens with Down at the chosen item and with Up at the last item', async () => {
    const { fixture, root } = await render();

    expect((await key(fixture, trigger(root), 'ArrowDown')).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(items(root)[1]);

    await key(fixture, trigger(root), 'ArrowDown');
    expect(trigger(root).getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(items(root)[1]);

    await key(fixture, document.activeElement, 'Escape');
    await key(fixture, trigger(root), 'ArrowUp');

    expect(document.activeElement).toBe(items(root)[2]);
  });

  it('opens and moves focus without cancelling keys replayed after hydration', async () => {
    const { fixture, root } = await render();

    for (const [target, name, index] of [
      [trigger(root), 'ArrowDown', 1],
      [items(root)[1], 'End', 2],
    ] as const) {
      const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
      replay(target, event);
      await settle(fixture);

      expect(trigger(root).getAttribute('aria-expanded')).toBe('true');
      expect(document.activeElement).toBe(items(root)[index]);
    }
  });

  it('moves with the arrow keys, wraps around and jumps with Home and End', async () => {
    const { fixture, root } = await render();
    const [first, , third] = items(root);

    await key(fixture, trigger(root), 'ArrowDown');
    await key(fixture, document.activeElement, 'ArrowDown');

    expect(document.activeElement).toBe(third);

    await key(fixture, document.activeElement, 'ArrowDown');

    expect(document.activeElement).toBe(first);

    await key(fixture, document.activeElement, 'ArrowUp');

    expect(document.activeElement).toBe(third);

    await key(fixture, document.activeElement, 'Home');

    expect(document.activeElement).toBe(first);

    await key(fixture, document.activeElement, 'End');

    expect(document.activeElement).toBe(third);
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

  it('runs a chosen item (button or link), closes and returns focus to the button', async () => {
    const { fixture, root } = await render();

    await key(fixture, trigger(root), 'ArrowDown');
    items(root)[2]?.click();
    await settle(fixture);

    expect(fixture.componentInstance.picked).toEqual(['fr']);
    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger(root));

    await key(fixture, trigger(root), 'ArrowDown');
    items(root)[0]?.click();
    await settle(fixture);

    expect(fixture.componentInstance.picked).toEqual(['fr', 'en']);
    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');
  });

  it('runs a link with Space too', async () => {
    const { fixture, root } = await render();

    await key(fixture, trigger(root), 'ArrowDown');
    const event = await key(fixture, items(root)[0] ?? null, ' ');

    expect(event.defaultPrevented).toBe(true);
    expect(fixture.componentInstance.picked).toEqual(['en']);
  });

  it('closes when a click lands outside, and when focus moves to an element outside', async () => {
    const { fixture, root } = await render();

    await key(fixture, trigger(root), 'ArrowDown');
    document.body.click();
    await settle(fixture);

    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');

    await key(fixture, trigger(root), 'ArrowDown');
    items(root)[0]?.dispatchEvent(
      new FocusEvent('focusout', { bubbles: true, relatedTarget: find(root, '#after') }),
    );
    await settle(fixture);

    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');
  });

  it('manages the native layer from the bound open state and cleans up exactly once per open', async () => {
    const { fixture, root } = await renderBound();
    const list = find(root, '[role="menu"]');
    const show = jest.fn();
    const hide = jest.fn();
    Object.defineProperties(list, { showPopover: { value: show }, hidePopover: { value: hide } });
    const removeScroll = jest.spyOn(document, 'removeEventListener');
    const removeResize = jest.spyOn(window, 'removeEventListener');

    fixture.componentInstance.open.set(true);
    await settle(fixture);

    expect(list.hidden).toBe(false);
    expect(trigger(root).getAttribute('aria-expanded')).toBe('true');
    expect(show).toHaveBeenCalledTimes(1);

    await settle(fixture);
    await settle(fixture);

    expect(show).toHaveBeenCalledTimes(1);

    fixture.componentInstance.open.set(false);
    await settle(fixture);

    expect(list.hidden).toBe(true);
    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');
    expect(hide).toHaveBeenCalledTimes(1);
    expect(list.style.top).toBe('');
    expect(list.style.left).toBe('');
    expect(list.style.maxWidth).toBe('');
    expect(list.style.maxHeight).toBe('');

    fixture.componentInstance.open.set(true);
    await settle(fixture);

    expect(show).toHaveBeenCalledTimes(2);

    window.dispatchEvent(new Event('resize'));
    await settle(fixture);

    expect(list.hidden).toBe(true);
    expect(fixture.componentInstance.open()).toBe(false);
    expect(hide).toHaveBeenCalledTimes(2);
    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');

    fixture.destroy();

    expect(show).toHaveBeenCalledTimes(2);
    expect(hide).toHaveBeenCalledTimes(2);
    expect(removeScroll.mock.calls.filter(([name]) => name === 'scroll')).toHaveLength(2);
    expect(removeResize.mock.calls.filter(([name]) => name === 'resize')).toHaveLength(2);
  });

  it('hides the native layer when placement leaves auto and shows it again when auto returns', async () => {
    const { fixture, root } = await renderBound();
    const list = find(root, '[role="menu"]');
    const show = jest.fn();
    const hide = jest.fn();
    Object.defineProperties(list, { showPopover: { value: show }, hidePopover: { value: hide } });
    const removeScroll = jest.spyOn(document, 'removeEventListener');
    const removeResize = jest.spyOn(window, 'removeEventListener');

    fixture.componentInstance.open.set(true);
    await settle(fixture);

    expect(show).toHaveBeenCalledTimes(1);
    expect(list.getAttribute('popover')).toBe('manual');
    for (const property of ['top', 'left', 'max-width', 'max-height'])
      expect(list.style.getPropertyValue(property)).not.toBe('');

    fixture.componentInstance.placement.set('below');
    await settle(fixture);

    expect(list.hasAttribute('popover')).toBe(false);
    expect(list.style.top).toBe('');
    expect(list.style.left).toBe('');
    expect(list.style.maxWidth).toBe('');
    expect(list.style.maxHeight).toBe('');
    expect(list.hidden).toBe(false);
    expect(trigger(root).getAttribute('aria-expanded')).toBe('true');
    expect(fixture.componentInstance.open()).toBe(true);
    expect(hide).not.toHaveBeenCalled();
    expect(removeScroll.mock.calls.filter(([name]) => name === 'scroll')).toHaveLength(1);
    expect(removeResize.mock.calls.filter(([name]) => name === 'resize')).toHaveLength(1);

    fixture.componentInstance.placement.set('auto');
    await settle(fixture);

    expect(list.hasAttribute('popover')).toBe(true);
    expect(show).toHaveBeenCalledTimes(2);

    await settle(fixture);
    await settle(fixture);

    expect(show).toHaveBeenCalledTimes(2);
    expect(hide).not.toHaveBeenCalled();
    expect(list.hidden).toBe(false);
    expect(trigger(root).getAttribute('aria-expanded')).toBe('true');

    fixture.componentInstance.open.set(false);
    await settle(fixture);

    expect(list.hidden).toBe(true);
    expect(trigger(root).getAttribute('aria-expanded')).toBe('false');
    expect(hide).toHaveBeenCalledTimes(1);
    for (const property of ['top', 'left', 'max-width', 'max-height'])
      expect(list.style.getPropertyValue(property)).toBe('');
    expect(removeScroll.mock.calls.filter(([name]) => name === 'scroll')).toHaveLength(2);
    expect(removeResize.mock.calls.filter(([name]) => name === 'resize')).toHaveLength(2);

    fixture.destroy();

    expect(show).toHaveBeenCalledTimes(2);
    expect(hide).toHaveBeenCalledTimes(1);
    expect(removeScroll.mock.calls.filter(([name]) => name === 'scroll')).toHaveLength(2);
    expect(removeResize.mock.calls.filter(([name]) => name === 'resize')).toHaveLength(2);
  });
});
