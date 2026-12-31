import { Component, Injectable } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ICON_PATHS } from '@basic/components';
import {
  provideTransloco,
  provideTranslocoScope,
  type Translation,
  type TranslocoLoader,
} from '@jsverse/transloco';

import { find } from '../../../testing/dom';
import { StyleguideIcons } from '../icons/styleguide-icons';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideActions } from './styleguide-actions';

/** The sections of the part, and the icons that moved to the Basics page (same examples). */
const ACTIONS_SECTIONS = [
  { anchor: 'actions' },
  { anchor: 'actions-links' },
  { anchor: 'actions-icons' },
] as const;

// the texts of the components (core.json) come from the app's loader at run time
@Injectable()
class CoreTexts implements TranslocoLoader {
  public getTranslation(): Promise<Translation> {
    return import('@basic/i18n/en/core.json').then(module => module.default as Translation);
  }
}

@Component({
  imports: [StyleguideActions, StyleguideIcons],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-actions /><bx-styleguide-icons />',
})
class Host {}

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

  await fixture.whenStable();
  fixture.detectChanges();

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

describe('StyleguideActions', () => {
  it('shows the shared handle states and wrapping row pattern in both schemes at navigator and full width', async () => {
    const { root } = await render();
    const stages = root.querySelectorAll('.handle-stage');
    expect(stages).toHaveLength(2);
    for (const stage of stages) {
      expect(
        Array.from(stage.querySelectorAll('.handle-states bx-drag-handle'), handle =>
          handle.getAttribute('data-state'),
        ),
      ).toEqual(['normal', 'hover', 'dragging', 'disabled']);
      expect(stage.querySelectorAll('.folder-rows')).toHaveLength(2);
      expect(stage.querySelectorAll('.folder-row')).toHaveLength(14);
      expect(stage.querySelectorAll('.handle-spacer')).toHaveLength(2);
      expect(stage.querySelectorAll('.folder-row [disabled]')).toHaveLength(2);
      expect(stage.querySelectorAll('bx-menu-button .list.auto')).toHaveLength(14);
    }
  });

  it('gives each search landmark a unique name across the action bar examples and schemes', async () => {
    const { root } = await render();
    const names = Array.from(root.querySelectorAll('[role="search"]'), landmark =>
      landmark.getAttribute('aria-label'),
    );

    // the plain bar, and in each scheme the navigation example and the two lists with a selection
    expect(names).toHaveLength(7);
    expect(names.every(name => name !== null && name.trim().length > 0)).toBe(true);
    expect(new Set(names).size).toBe(names.length);
  });

  it('groups search, navigation and creation in that order in both schemes', async () => {
    const { root } = await render();
    const bars = root.querySelectorAll('bx-action-bar.grouped');
    expect(bars).toHaveLength(2);
    for (const bar of bars) {
      const filters = find(bar, '.filters');
      expect(Array.from(filters.children).map(control => control.tagName)).toEqual([
        'BX-FORM-FIELD',
        'A',
        'BX-BUTTON',
      ]);
      expect(find(filters, 'a').textContent).toContain('Content library');
      expect(find(filters, 'bx-button').textContent).toContain('Add entry');
      expect(find(bar, '.actions').childElementCount).toBe(0);
    }
  });

  it('changes the filters of a list into the bar of the selection and back in both schemes', async () => {
    const { fixture, root } = await render();
    const lists = root.querySelectorAll('bx-list-toolbar');
    expect(lists).toHaveLength(4);
    expect(Array.from(lists, list => list.querySelector('.bulk') !== null)).toEqual([
      false,
      true,
      false,
      true,
    ]);
    for (const bar of root.querySelectorAll('bx-list-toolbar .bulk')) {
      expect(find(bar, '.count').textContent).toBe('3 selected');
      expect(bar.querySelectorAll('.action')).toHaveLength(4);
    }
    // Both schemes show the same example, so one button ends the selection in both.
    find<HTMLButtonElement>(root, 'bx-list-toolbar .clear button').click();
    fixture.detectChanges();
    expect(root.querySelector('bx-list-toolbar .bulk')).toBeNull();
  });

  it('puts creation before the count, info button and full-width explanation in both schemes', async () => {
    const { fixture, root } = await render();
    const bars = root.querySelectorAll('bx-action-bar.stacked');
    expect(bars).toHaveLength(4);
    for (const [index, bar] of Array.from(bars).entries()) {
      const create = find(bar, '.filters > bx-button');
      const summary = find(bar, '.summary');
      const count = find(summary, '.summary-line > p');
      const info = find<HTMLButtonElement>(summary, '.toggle');
      const note = find<HTMLElement>(summary, '[role="note"]');
      expect(find(bar, 'button')).toBe(find(create, 'button'));
      expect(create.textContent).toContain('New entry');
      expect(create.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(4);
      expect(count.compareDocumentPosition(info) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(4);
      expect(info.nextElementSibling).toBe(note);
      expect(note.parentElement?.parentElement).toBe(count.parentElement);
      expect(note.hidden).toBe(index % 2 === 0);
      info.click();
      fixture.detectChanges();
      expect(note.hidden).toBe(index % 2 !== 0);
      expect(find(bar, '.filters > bx-button')).toBe(create);
      expect(find(summary, '.summary-line > p')).toBe(count);
    }
  });

  it('gives every section a heading, a "When to use" line, an example, collapsible code and a keyboard list', async () => {
    const { root } = await render();

    for (const { anchor } of ACTIONS_SECTIONS) {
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
    expect(root.textContent).not.toMatch(/\b(button|link|search)\.[a-z]+\b/);
  });

  it('shows all four variants in all six states, with the loading and disabled states real', async () => {
    const { root } = await render();
    const rows = Array.from(root.querySelectorAll('#actions tbody tr'));

    expect(rows.map(row => row.querySelector('th')?.textContent?.trim())).toEqual([
      'Primary',
      'Secondary',
      'Tertiary',
      'Danger',
    ]);

    for (const row of rows) {
      const buttons = Array.from(row.querySelectorAll('bx-button'));

      expect(buttons).toHaveLength(6);
      expect(buttons.map(button => button.getAttribute('data-state'))).toEqual([
        null,
        'hover',
        'focus',
        'active',
        null,
        null,
      ]);
      expect(buttons[4]?.querySelector('button')?.disabled).toBe(true);
      expect(buttons[5]?.querySelector('button')?.getAttribute('aria-busy')).toBe('true');
    }
  });

  it('gives every button an accessible name, also the icon buttons', async () => {
    const { root } = await render();
    const buttons = Array.from(root.querySelectorAll('button'));

    expect(buttons.length).toBeGreaterThan(30);

    for (const button of buttons) {
      const name = button.getAttribute('aria-label') ?? button.textContent?.trim() ?? '';

      expect({ html: button.outerHTML.slice(0, 80), named: name !== '' }).toEqual({
        html: button.outerHTML.slice(0, 80),
        named: true,
      });
    }

    expect(
      Array.from(root.querySelectorAll('bx-icon-button button')).map(button =>
        button.getAttribute('aria-label'),
      ),
    ).toEqual(['Add item', 'Search', 'Close', 'Open image viewer', 'Delete item', 'Delete item']);
  });

  it('counts the presses of the "Try it" button', async () => {
    const { fixture, root } = await render();
    const output = root.querySelector('[data-testid="presses"]');

    expect(output?.textContent).toContain('0');

    output?.previousElementSibling?.querySelector('button')?.click();
    fixture.detectChanges();

    expect(output?.textContent).toContain('1');
  });

  it('lets the visitor switch the "Try it" button into the loading state, where presses count for nothing', async () => {
    const { fixture, root } = await render();
    const output = find(root, '[data-testid="presses"]');
    const button = find<HTMLButtonElement>(
      root,
      '[data-testid="presses"]',
    ).previousElementSibling?.querySelector('button');
    const busy = find<HTMLInputElement>(root, '#actions input[role="switch"]');

    expect(busy.labels?.[0]?.textContent).toContain('Show the loading state');

    busy.click();
    fixture.detectChanges();

    expect(button?.getAttribute('aria-busy')).toBe('true');

    button?.click();
    fixture.detectChanges();

    expect(output.textContent).toContain('0');

    busy.click();
    fixture.detectChanges();

    expect(button?.getAttribute('aria-busy')).toBeNull();

    button?.click();
    fixture.detectChanges();

    expect(output.textContent).toContain('1');
  });

  it('shows every link state, the current page and an external link that opens safely', async () => {
    const { root } = await render();
    const links = Array.from(root.querySelectorAll('#actions-links bx-link'));

    expect(links.map(link => link.getAttribute('data-state'))).toEqual([
      null,
      'hover',
      'focus',
      'active',
      'visited',
      null,
      null,
    ]);
    expect(root.querySelector('#actions-links a[aria-current="page"]')).not.toBeNull();
    expect(root.querySelector('#actions-links a[target="_blank"]')?.getAttribute('rel')).toBe(
      'noopener noreferrer',
    );
  });

  it('lists every icon of the set, including the contact-label icons', async () => {
    const { root } = await render();
    const items = Array.from(root.querySelectorAll('#actions-icons ul.icons li'));

    expect(items.map(item => item.querySelector('code')?.textContent?.trim())).toEqual(
      Object.keys(ICON_PATHS),
    );
    expect(Object.keys(ICON_PATHS)).toEqual(expect.arrayContaining(['call', 'smartphone', 'fax']));

    for (const item of items) {
      expect(item.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
      expect(item.querySelector('code')?.textContent?.trim().length).toBeGreaterThan(2);
    }
  });
});
