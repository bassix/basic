import { Component, Injectable } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ToastRegion } from '@basic/components';
import {
  type Translation,
  type TranslocoLoader,
  TranslocoService,
  provideTransloco,
  provideTranslocoScope,
} from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { polyfillDialog } from '../../../testing/dialog';
import { find } from '../../../testing/dom';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';
import { StyleguideToast } from '../toast/styleguide-toast';

import { StyleguideOverlays } from './styleguide-overlays';

/** The sections of the part, and the toast that moved to the Feedback page (same examples). */
const OVERLAYS_SECTIONS = ['overlays', 'overlays-drawer', 'overlays-tooltip', 'overlays-toast'].map(
  anchor => ({ anchor }),
);

// the texts of the components (core.json) come from the app's loader at run time
@Injectable()
class CoreTexts implements TranslocoLoader {
  public getTranslation(): Promise<Translation> {
    return import('@basic/i18n/en/core.json').then(module => module.default as Translation);
  }
}

@Component({
  imports: [StyleguideOverlays, StyleguideToast, ToastRegion],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-overlays /><bx-styleguide-toast /><bx-toast-region />',
})
class Host {}

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

async function render(): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement }> {
  TestBed.configureTestingModule({
    providers: [
      provideTransloco({
        config: { availableLangs: ['en'], defaultLang: 'en' },
        loader: CoreTexts,
      }),
    ],
  });
  const fixture = TestBed.createComponent(Host);
  const transloco = TestBed.inject(TranslocoService);

  // the first load of a catalogue is slow: wait for the core texts and then until the section headings have text
  await firstValueFrom(transloco.load('en'));
  await settle(fixture);

  for (
    let round = 0;
    round < 50 && !(fixture.nativeElement as HTMLElement).querySelector('h2')?.textContent;
    round++
  ) {
    await new Promise(resolve => setTimeout(resolve, 20));
    await settle(fixture);
  }
  document.body.append(fixture.nativeElement as HTMLElement);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

beforeAll(polyfillDialog);

afterEach(() => {
  document.body.replaceChildren();
});

describe('StyleguideOverlays', () => {
  it('gives every section a heading, a "When to use" line, an example, collapsible code and a keyboard list', async () => {
    const { root } = await render();

    for (const { anchor } of OVERLAYS_SECTIONS) {
      const section = root.querySelector(`bx-styleguide-section > section#${anchor}`);

      expect({ anchor, found: section !== null }).toEqual({ anchor, found: true });
      expect(section?.querySelector('h2')?.textContent?.trim().length).toBeGreaterThan(3);
      expect(section?.querySelector('.when')?.textContent?.trim().length).toBeGreaterThan(20);
      expect(section?.querySelector('.example')?.children.length).toBeGreaterThan(0);
      expect({ anchor, code: section?.querySelector('details pre code') !== null }).toEqual({
        anchor,
        code: true,
      });
      expect(section?.querySelector('bx-styleguide-notes h3')?.textContent).toContain(
        'Keyboard and screen reader',
      );
      expect(section?.querySelectorAll('bx-styleguide-notes li').length).toBeGreaterThanOrEqual(3);
    }
  });

  it('shows no missing translation: no text of the part is a raw key', async () => {
    const { root } = await render();

    expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
    expect(root.textContent).not.toMatch(/\b(pagination|toast|dialog|nav)\.[a-z]+\b/);
  });

  it('opens the dialog from its button, closes it with Cancel and returns focus to the button', async () => {
    const { fixture, root } = await render();
    const opener = find<HTMLButtonElement>(root, '[data-testid="open-dialog"] button');
    const dialog = find<HTMLDialogElement>(root, '#overlays dialog');

    expect(dialog.open).toBe(false);

    opener.focus();
    opener.click();
    await settle(fixture);

    expect(dialog.open).toBe(true);
    expect(dialog.getAttribute('aria-labelledby')).toBe(find(dialog, 'h2').id);
    expect(find(dialog, 'h2').textContent?.trim()).toBe('Delete message?');

    Array.from(dialog.querySelectorAll('footer button'))
      .find(button => button.textContent?.trim() === 'Cancel')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle(fixture);

    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('confirms the delete with a toast in the live region, without moving the focus', async () => {
    const { fixture, root } = await render();
    const opener = find<HTMLButtonElement>(root, '[data-testid="open-dialog"] button');
    const dialog = find<HTMLDialogElement>(root, '#overlays dialog');

    opener.focus();
    opener.click();
    await settle(fixture);
    Array.from(dialog.querySelectorAll('footer button'))
      .find(button => button.textContent?.trim() === 'Delete message')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle(fixture);

    expect(dialog.open).toBe(false);
    expect(find(root, 'bx-toast-region .region bx-toast').textContent).toContain(
      'The message was deleted.',
    );
    expect(document.activeElement).toBe(opener);
  });

  it('opens the drawer from its button and closes it with the close button', async () => {
    const { fixture, root } = await render();
    const opener = find<HTMLButtonElement>(root, '[data-testid="open-drawer"] button');
    const drawer = find<HTMLDialogElement>(root, '#overlays-drawer dialog');

    opener.focus();
    opener.click();
    await settle(fixture);

    expect(drawer.open).toBe(true);
    expect(drawer.getAttribute('data-placement')).toBe('end');

    find<HTMLButtonElement>(drawer, 'header button').click();
    await settle(fixture);

    expect(drawer.open).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('shows the tooltip hidden and in the forced shown state, linked to its control', async () => {
    const { root } = await render();
    const [hidden, shown] = Array.from(
      root.querySelectorAll('[data-testid="states-tooltip"] bx-tooltip'),
    );

    expect(hidden?.querySelector('[role="tooltip"]')?.hasAttribute('data-open')).toBe(false);
    expect(shown?.getAttribute('data-state')).toBe('shown');
    expect(hidden?.querySelector('button')?.getAttribute('aria-describedby')).toBe(
      hidden?.querySelector('[role="tooltip"]')?.id,
    );
    expect(hidden?.querySelector('button')?.getAttribute('aria-label')).toBe('About the price');
  });

  it('shows one static toast per kind and puts a toast into the live region per button', async () => {
    const { fixture, root } = await render();
    const kinds = Array.from(root.querySelectorAll('[data-testid="toast-kinds"] bx-toast'));

    expect(kinds.map(toast => toast.getAttribute('data-kind'))).toEqual([
      'info',
      'success',
      'warning',
      'error',
    ]);

    const buttons = Array.from(
      root.querySelectorAll<HTMLButtonElement>('[data-testid="toast-buttons"] button'),
    );

    expect(buttons.map(button => button.textContent?.trim())).toEqual([
      'Show information',
      'Show success',
      'Show warning',
      'Show error',
      'Show toast with action',
    ]);

    buttons[3]?.click();
    await settle(fixture);

    const region = find(root, 'bx-toast-region .region');

    expect(region.querySelectorAll('bx-toast')).toHaveLength(1);
    expect(region.textContent).toContain('The message could not be sent. Try again.');
    expect(region.querySelector('bx-toast')?.getAttribute('data-kind')).toBe('error');
  });

  it('lets the visitor dismiss a static sample', async () => {
    const { fixture, root } = await render();

    find<HTMLButtonElement>(root, '[data-testid="toast-kinds"] bx-toast button.dismiss').click();
    await settle(fixture);

    expect(root.querySelectorAll('[data-testid="toast-kinds"] bx-toast')).toHaveLength(3);
  });
});
