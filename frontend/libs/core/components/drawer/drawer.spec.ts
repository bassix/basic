import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTransloco } from '@jsverse/transloco';

import { CoreTexts } from '../../testing/core-texts';
import { polyfillDialog } from '../../testing/dialog';
import { find } from '../../testing/dom';

import { Drawer } from './drawer';

@Component({
  imports: [Drawer],
  template: `<button id="opener" type="button" (click)="open.set(true)">Filters</button>
    <bx-drawer heading="Filters" [(open)]="open">
      <label><input id="stock" type="checkbox" /> In stock</label>
      <div dialog-actions><button id="apply" type="button" (click)="open.set(false)">Apply</button></div>
    </bx-drawer>`,
})
class Host {
  public readonly open = signal(false);
}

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

async function open(fixture: ComponentFixture<Host>, root: HTMLElement): Promise<void> {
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

describe('Drawer', () => {
  it('is the modal dialog placed at the right edge, named by its heading', async () => {
    const { root } = await render();
    const dialog = find<HTMLDialogElement>(root, 'dialog');

    expect(dialog.getAttribute('data-placement')).toBe('end');
    expect(dialog.getAttribute('aria-labelledby')).toBe(find(root, 'h2').id);
    expect(find(root, 'h2').textContent.trim()).toBe('Filters');
    expect(dialog.open).toBe(false);
  });

  it('projects the content and the actions like the dialog', async () => {
    const { root } = await render();

    expect(find(root, '.body #stock').tagName).toBe('INPUT');
    expect(find(root, 'footer #apply').textContent.trim()).toBe('Apply');
  });

  it('opens as a modal and moves focus inside', async () => {
    const { fixture, root } = await render();
    const dialog = find<HTMLDialogElement>(root, 'dialog');

    await open(fixture, root);

    expect(dialog.open).toBe(true);
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('closes with the close button and returns focus to the button that opened it', async () => {
    const { fixture, root } = await render();

    await open(fixture, root);
    find<HTMLButtonElement>(root, 'header button').click();
    await settle(fixture);

    expect(fixture.componentInstance.open()).toBe(false);
    expect(find<HTMLDialogElement>(root, 'dialog').open).toBe(false);
    expect(document.activeElement).toBe(find(root, '#opener'));
  });

  it('follows the browser when Escape closes it', async () => {
    const { fixture, root } = await render();
    const dialog = find<HTMLDialogElement>(root, 'dialog');

    await open(fixture, root);
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    dialog.removeAttribute('open');
    dialog.dispatchEvent(new Event('close'));
    await settle(fixture);

    expect(fixture.componentInstance.open()).toBe(false);
    expect(document.activeElement).toBe(find(root, '#opener'));
  });

  it('closes with an action inside and returns focus', async () => {
    const { fixture, root } = await render();

    await open(fixture, root);
    find<HTMLButtonElement>(root, '#apply').click();
    await settle(fixture);

    expect(document.activeElement).toBe(find(root, '#opener'));
  });

  it('emits closed after restoring focus to the opener', async () => {
    const { fixture, root } = await render();
    const drawer = fixture.debugElement.children[1]?.componentInstance as Drawer;
    const closed = jest.fn(() => document.activeElement);
    drawer.closed.subscribe(closed);
    await open(fixture, root);
    find<HTMLButtonElement>(root, '#apply').click();
    await settle(fixture);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(closed.mock.results[0]?.value).toBe(find(root, '#opener'));
  });
});
