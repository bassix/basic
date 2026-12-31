import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTransloco } from '@jsverse/transloco';

import { CoreTexts } from '../../testing/core-texts';
import { polyfillDialog } from '../../testing/dialog';
import { find } from '../../testing/dom';

import { Dialog } from './dialog';

@Component({
  imports: [Dialog],
  template: `<button id="opener" type="button" (click)="open.set(true)">Open</button>
    <bx-dialog heading="Delete message?" [(open)]="open" [locked]="locked()" [closeGuard]="guard()" (closed)="onClosed()">
      <p>The message is removed.</p>
      <div dialog-actions>
        <button id="cancel" type="button" (click)="open.set(false)">Cancel</button>
        <button id="confirm" type="button">Delete</button>
      </div>
    </bx-dialog><button id="next" type="button">Next field</button>`,
})
class Host {
  public readonly open = signal(false);
  public readonly locked = signal(false);
  public readonly guard = signal<(() => boolean | Promise<boolean>) | null>(null);
  public readonly onClosed = jest.fn();
}

@Component({
  imports: [Dialog],
  template: `<bx-dialog heading="No buttons" [(open)]="open"><p>Text only</p></bx-dialog>`,
})
class Plain {
  public readonly open = signal(false);
}

@Component({
  imports: [Dialog],
  template: '<bx-dialog heading="Reply" size="large"><p>Editor</p></bx-dialog>',
})
class LargeDialogHost {}

@Component({
  imports: [Dialog],
  template: `<bx-dialog heading="Delete message?" describedBy="consequence">
    <p id="consequence">The message is removed.</p>
    <p>It stays in the trash for 30 days.</p>
  </bx-dialog>`,
})
class DescribedDialogHost {}

@Component({
  imports: [Dialog],
  template: '<bx-dialog heading="Reply" size="content"><p>Compact editor</p></bx-dialog>',
})
class ContentDialogHost {}

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

async function render(): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement }> {
  const fixture = TestBed.createComponent(Host);

  await settle(fixture);
  document.body.append(fixture.nativeElement as HTMLElement);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

/** Opens the dialog the way a visitor does: focus the trigger button, press it. */
async function openFromButton(fixture: ComponentFixture<Host>, root: HTMLElement): Promise<void> {
  const opener = find<HTMLButtonElement>(root, '#opener');

  opener.focus();
  opener.click();
  await settle(fixture);
}

beforeAll(polyfillDialog);

beforeEach(() => {
  TestBed.configureTestingModule({
    providers: [
      provideTransloco({
        config: { availableLangs: ['en'], defaultLang: 'en' },
        loader: CoreTexts,
      }),
    ],
  });
});

afterEach(() => {
  document.body.replaceChildren();
});

describe('Dialog', () => {
  it('is a native dialog element that starts closed, named by its heading', async () => {
    const { root } = await render();
    const dialog = find<HTMLDialogElement>(root, 'dialog');
    const heading = find(root, 'h2');

    expect(dialog.open).toBe(false);
    expect(dialog.getAttribute('data-size')).toBe('default');
    expect(dialog.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(heading.textContent.trim()).toBe('Delete message?');
  });

  it('is described by the one text its page names, and by none without it', async () => {
    const described = TestBed.createComponent(DescribedDialogHost);
    described.detectChanges();
    const { root } = await render();

    expect(
      find(described.nativeElement as HTMLElement, 'dialog').getAttribute('aria-describedby'),
    ).toBe('consequence');
    expect(find(root, 'dialog').hasAttribute('aria-describedby')).toBe(false);
  });

  it('opts a work dialog into the larger scrollable layout', () => {
    const fixture = TestBed.createComponent(LargeDialogHost);
    fixture.detectChanges();

    expect(
      find<HTMLDialogElement>(fixture.nativeElement as HTMLElement, 'dialog').dataset['size'],
    ).toBe('large');
  });

  it('opts a compact editor into a content-sized, viewport-capped layout', () => {
    const fixture = TestBed.createComponent(ContentDialogHost);
    fixture.detectChanges();

    expect(
      find<HTMLDialogElement>(fixture.nativeElement as HTMLElement, 'dialog').dataset['size'],
    ).toBe('content');
  });

  it('opens as a modal dialog when `open` becomes true', async () => {
    const { fixture, root } = await render();
    const dialog = find<HTMLDialogElement>(root, 'dialog');
    const showModal = jest.spyOn(dialog, 'showModal');

    await openFromButton(fixture, root);

    expect(showModal).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(true);
  });

  it('moves focus into the dialog: the first focusable element, which is the close button', async () => {
    const { fixture, root } = await render();

    await openFromButton(fixture, root);

    const dialog = find(root, 'dialog');

    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close');
  });

  it('keeps focus where the browser put it when it is already inside', async () => {
    const { fixture, root } = await render();
    const dialog = find<HTMLDialogElement>(root, 'dialog');
    const confirm = find<HTMLButtonElement>(root, '#confirm');

    // a browser focuses an `autofocus` element itself while it shows the modal dialog
    jest.spyOn(dialog, 'showModal').mockImplementation(() => {
      dialog.setAttribute('open', '');
      confirm.focus();
    });
    await openFromButton(fixture, root);

    expect(document.activeElement).toBe(confirm);
  });

  it('starts on the close control when the browser initially focuses the scroll container', async () => {
    const { fixture, root } = await render();
    const dialog = find<HTMLDialogElement>(root, 'dialog');
    const region = find<HTMLElement>(root, '.scroll-region');
    region.tabIndex = 0;
    jest.spyOn(dialog, 'showModal').mockImplementation(() => {
      dialog.setAttribute('open', '');
      region.focus();
    });
    await openFromButton(fixture, root);
    expect(document.activeElement).toBe(find(root, 'header button'));
  });

  it('closes with the close button, reports it and returns focus to the button that opened it', async () => {
    const { fixture, root } = await render();

    await openFromButton(fixture, root);
    find<HTMLButtonElement>(root, 'header button').click();
    await settle(fixture);

    expect(fixture.componentInstance.open()).toBe(false);
    expect(find<HTMLDialogElement>(root, 'dialog').open).toBe(false);
    expect(document.activeElement).toBe(find(root, '#opener'));
  });

  it('closes with a button inside and returns focus to the button that opened it', async () => {
    const { fixture, root } = await render();

    await openFromButton(fixture, root);
    find<HTMLButtonElement>(root, '#cancel').click();
    await settle(fixture);

    expect(document.activeElement).toBe(find(root, '#opener'));
  });

  it('notifies consumers after restoring the opener so they can choose the next editing target', async () => {
    const { fixture, root } = await render();
    await openFromButton(fixture, root);
    expect(fixture.componentInstance.onClosed).not.toHaveBeenCalled();
    fixture.componentInstance.onClosed.mockImplementation(() => {
      expect(document.activeElement).toBe(find(root, '#opener'));
      find<HTMLButtonElement>(root, '#next').focus();
    });
    find<HTMLButtonElement>(root, '#cancel').click();
    await settle(fixture);
    expect(fixture.componentInstance.onClosed).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(find(root, '#next'));
  });

  it('follows the browser when Escape closes the dialog: `open` becomes false and focus returns', async () => {
    const { fixture, root } = await render();
    const dialog = find<HTMLDialogElement>(root, 'dialog');

    await openFromButton(fixture, root);
    // Escape in a browser: a cancel event, then the dialog closes itself and fires `close`
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    dialog.removeAttribute('open');
    dialog.dispatchEvent(new Event('close'));
    await settle(fixture);

    expect(fixture.componentInstance.open()).toBe(false);
    expect(document.activeElement).toBe(find(root, '#opener'));
  });

  it('can be opened again after it was closed', async () => {
    const { fixture, root } = await render();

    await openFromButton(fixture, root);
    find<HTMLButtonElement>(root, '#cancel').click();
    await settle(fixture);
    await openFromButton(fixture, root);

    expect(find<HTMLDialogElement>(root, 'dialog').open).toBe(true);
  });

  it('does not return focus to a trigger that has left the page', async () => {
    const { fixture, root } = await render();

    await openFromButton(fixture, root);
    const opener = find(root, '#opener');

    opener.remove();
    find<HTMLButtonElement>(root, '#cancel').click();
    await settle(fixture);

    expect(document.activeElement).not.toBe(opener);
  });

  it('focuses the dialog itself when it has nothing focusable', async () => {
    const fixture = TestBed.createComponent(Plain);

    await settle(fixture);
    fixture.componentInstance.open.set(true);
    await settle(fixture);

    const dialog = find<HTMLDialogElement>(fixture.nativeElement as HTMLElement, 'dialog');

    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('puts the actions into the footer and the content into the body', async () => {
    const { root } = await render();

    expect(find(root, '.body').textContent.trim()).toBe('The message is removed.');
    expect(find(root, 'footer').querySelectorAll('button')).toHaveLength(2);
  });

  it('marks hidden content on open and scroll, follows resized content and disconnects on close', async () => {
    const previous = globalThis.ResizeObserver;
    let resized: () => void = () => undefined;
    const observe = jest.fn<void, [Element]>();
    const disconnect = jest.fn();
    globalThis.ResizeObserver = class {
      public readonly observe = observe;
      public readonly disconnect = disconnect;
      public readonly unobserve = jest.fn();
      constructor(callback: ResizeObserverCallback) {
        resized = () => callback([], this);
      }
    };
    try {
      const { fixture, root } = await render();
      const region = find<HTMLElement>(root, '.scroll-region');
      const footer = find(root, 'footer');
      let height = 600;
      Object.defineProperties(region, {
        scrollHeight: { get: () => height },
        clientHeight: { value: 200 },
      });
      await openFromButton(fixture, root);
      expect(footer.classList.contains('content-below')).toBe(true);
      expect(observe.mock.calls.map(call => call[0])).toEqual([
        region,
        find(root, 'header'),
        find(root, '.body'),
      ]);
      region.scrollTop = 399.5;
      region.dispatchEvent(new Event('scroll'));
      await settle(fixture);
      expect(footer.classList.contains('content-below')).toBe(false);
      height = 800;
      resized();
      await settle(fixture);
      expect(footer.classList.contains('content-below')).toBe(true);
      height = 200;
      region.scrollTop = 0;
      resized();
      await settle(fixture);
      expect(footer.classList.contains('content-below')).toBe(false);
      fixture.componentInstance.open.set(false);
      await settle(fixture);
      expect(disconnect).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.ResizeObserver = previous;
    }
  });

  it('is a centered dialog, not a drawer', async () => {
    const { root } = await render();

    expect(find(root, 'dialog').getAttribute('data-placement')).toBe('center');
  });

  it('asks the top form guard when focus falls back to the body', async () => {
    const { fixture, root } = await render();
    const guard = jest.fn(() => true);
    fixture.componentInstance.guard.set(guard);
    await openFromButton(fixture, root);
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' }),
    );
    await settle(fixture);
    expect(guard).toHaveBeenCalledTimes(1);
    expect(find<HTMLDialogElement>(root, 'dialog').open).toBe(false);
  });

  it('owns Escape only while guarded or locked and ignores held keys', async () => {
    const { fixture, root } = await render();
    const host = fixture.componentInstance;
    const guard = jest.fn(() => false);
    await openFromButton(fixture, root);
    const dialog = find<HTMLDialogElement>(root, 'dialog');
    const escape = (repeat = false): boolean =>
      find(dialog, 'header button').dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape', repeat }),
      );
    expect(dialog.hasAttribute('closedby')).toBe(false);
    expect(escape()).toBe(true);
    host.guard.set(guard);
    await settle(fixture);
    expect(dialog.getAttribute('closedby')).toBe('none');
    expect(escape()).toBe(false);
    await settle(fixture);
    expect(escape(true)).toBe(false);
    expect(guard).toHaveBeenCalledTimes(1);
    expect(escape()).toBe(false);
    await settle(fixture);
    expect(guard).toHaveBeenCalledTimes(2);
    host.guard.set(null);
    host.locked.set(true);
    await settle(fixture);
    expect(dialog.getAttribute('closedby')).toBe('none');
    expect(escape()).toBe(false);
    await settle(fixture);
    expect(dialog.open).toBe(true);
    dialog.dispatchEvent(new Event('cancel'));
    dialog.close();
    await settle(fixture);
    expect(dialog.open).toBe(true);
    expect(host.onClosed).not.toHaveBeenCalled();
    host.locked.set(false);
    await settle(fixture);
    expect(dialog.hasAttribute('closedby')).toBe(false);
  });

  it('guards Escape and the close button while an embedded editor decides about unsaved changes', async () => {
    const { fixture, root } = await render();
    let decide: (allow: boolean) => void = () => undefined;
    const pending = new Promise<boolean>(resolve => {
      decide = resolve;
    });
    const guard = jest
      .fn<boolean | Promise<boolean>, []>()
      .mockReturnValueOnce(pending)
      .mockReturnValue(true);
    fixture.componentInstance.guard.set(guard);
    await openFromButton(fixture, root);
    const dialog = find<HTMLDialogElement>(root, 'dialog');
    const cancel = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    const close = find<HTMLButtonElement>(root, 'bx-icon-button button');
    close.click();
    expect(guard).toHaveBeenCalledTimes(1);
    decide(false);
    await settle(fixture);
    expect(dialog.open).toBe(true);
    close.click();
    await settle(fixture);
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(find(root, '#opener'));
  });
});

it.each(['native', 'programmatic'] as const)(
  'resets a pending close guard after a %s close even if its promise never settles',
  async close => {
    const { fixture, root } = await render();
    fixture.componentInstance.guard.set(() => new Promise<boolean>(() => undefined));
    await openFromButton(fixture, root);
    const dialog = find<HTMLDialogElement>(root, 'dialog');
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    if (close === 'native') dialog.close();
    else fixture.componentInstance.open.set(false);
    await settle(fixture);
    expect(dialog.open).toBe(false);
    const guard = jest.fn(() => true);
    fixture.componentInstance.guard.set(guard);
    await openFromButton(fixture, root);
    find<HTMLButtonElement>(root, 'header button').click();
    await settle(fixture);
    expect(guard).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(false);
  },
);
