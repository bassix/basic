import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Table, ToastService } from '@basic/components';
import { TranslocoService } from '@jsverse/transloco';

import admin from '../../../i18n/en/admin.json';
import polish from '../../../i18n/pl/admin.json';
import { polyfillDialog } from '../../../testing/dialog';
import { find, tabTo } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { type AdminListResult } from '../admin-list-selection';

import { ListSelectAll } from './list-select-all/list-select-all';
import { fittingActions, type ListAction, ListToolbar } from './list-toolbar';

const ACTIONS: readonly ListAction[] = [
  { id: 'purge', label: 'Delete permanently', kind: 'danger' },
  { id: 'done', label: 'Mark as done' },
  { id: 'matching', label: 'Select all 300', kind: 'select' },
  { id: 'lift', label: 'Lift', disabled: true, describedBy: 'why' },
];

@Component({
  imports: [ListToolbar, Table],
  template: `<bx-list-toolbar
      [selected]="ids().length"
      [actions]="actions()"
      [busy]="busy()"
      [status]="status()"
      [result]="result()"
      changedLabel="moved"
      (acted)="acted.push($event)"
      (cleared)="ids.set([])"
    >
      <input id="search" />
    </bx-list-toolbar>
    @if (rows().length) {
      <bx-table
        caption="People"
        [columns]="[{ key: 'name', label: 'Name' }]"
        [rows]="rows()"
        [selectable]="true"
        [selectedIds]="ids()"
        (selectedIdsChange)="ids.set($event)"
      />
    }`,
})
class List {
  public readonly ids = signal<readonly string[]>([]);
  public readonly actions = signal(ACTIONS);
  public readonly busy = signal(false);
  public readonly status = signal<string | undefined>(undefined);
  public readonly result = signal<AdminListResult | null>(null);
  public readonly rows = signal([
    { selectionId: 'a', name: 'Ada' },
    { selectionId: 'b', name: 'Ben' },
  ]);
  public readonly acted: string[] = [];
}

async function render(): Promise<{
  fixture: ComponentFixture<List>;
  root: HTMLElement;
  list: List;
}> {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage('en');
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const fixture = TestBed.createComponent(List);
  document.body.append(fixture.nativeElement as HTMLElement);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement, list: fixture.componentInstance };
}

const NONE = { changed: 0, unchanged: 0, skipped: 0, failed: 0, unknown: 0 };
/** Ada went to the trash, Ben stayed; or both went. */
const result = (refused: boolean): AdminListResult => ({
  counts: { ...NONE, changed: refused ? 1 : 2, skipped: refused ? 1 : 0 },
  rows: [
    { id: 'a', label: 'Ada', outcome: 'changed' },
    refused
      ? { id: 'b', label: 'Ben', outcome: 'skipped', reason: 'forbidden' }
      : { id: 'b', label: 'Ben', outcome: 'changed' },
  ],
});

beforeAll(polyfillDialog);

const names = (root: HTMLElement): (string | undefined)[] =>
  [...root.querySelectorAll('.action .text')].map(text => text.textContent?.trim());
const press = (root: HTMLElement, id: string): void =>
  find<HTMLButtonElement>(root, `[data-action="${id}"] button`).click();

describe('ListToolbar', () => {
  it('shows the filters alone, then the bar over them with the number, and never takes the filters away', async () => {
    const { fixture, root, list } = await render();
    expect(root.querySelector('.bulk')).toBeNull();
    expect(find(root, '.tools').classList.contains('covered')).toBe(false);

    list.ids.set(['a']);
    fixture.detectChanges();
    expect(find(root, '.bulk').getAttribute('aria-label')).toBe('1 selected');
    expect(find(root, '.count').textContent).toBe('1 selected');
    expect(find(root, '[role="status"].announcement').textContent).toBe('1 selected');
    expect(find(root, '.announcement').getAttribute('aria-live')).toBe('polite');
    expect(find(root, '.tools').classList.contains('covered')).toBe(true);
    expect(root.querySelectorAll('#search')).toHaveLength(1);

    list.status.set('All 300 are selected');
    fixture.detectChanges();
    expect(find(root, '.count').textContent).toBe('All 300 are selected');
  });

  it('puts the widening beside the number and what is dangerous last', async () => {
    const { fixture, root, list } = await render();
    list.ids.set(['a']);
    fixture.detectChanges();

    expect(names(root)).toEqual(['Select all 300', 'Mark as done', 'Lift', 'Delete permanently']);
    expect(find(root, '[data-action="purge"]').getAttribute('data-variant')).toBe('danger');
    expect(find(root, '[data-action="lift"] button').getAttribute('aria-describedby')).toBe('why');
  });

  it('runs an action once and none while the list is busy or the action is not available', async () => {
    const { fixture, root, list } = await render();
    list.ids.set(['a']);
    fixture.detectChanges();
    press(root, 'done');
    press(root, 'lift');
    list.busy.set(true);
    fixture.detectChanges();
    press(root, 'done');
    find<HTMLButtonElement>(root, '.clear button').click();
    expect(list.acted).toEqual(['done']);
    expect(list.ids()).toEqual(['a']);
  });

  it('has no bar for an account without any action, whatever is selected', async () => {
    const { fixture, root, list } = await render();
    list.ids.set(['a']);
    list.actions.set([]);
    fixture.detectChanges();
    expect(root.querySelector('.bulk, .announcement')).toBeNull();
    expect(find(root, '.tools').classList.contains('covered')).toBe(false);
  });

  it('gives the focus back to the control that selects the page when the selection is cleared', async () => {
    const { fixture, root, list } = await render();
    list.ids.set(['a']);
    fixture.detectChanges();
    const clear = find<HTMLButtonElement>(root, '.clear button');
    expect(clear.getAttribute('aria-label')).toBe('Clear selection');
    clear.focus();
    clear.click();
    fixture.detectChanges();
    expect(root.querySelector('.bulk')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('input[data-select-all]'));
    expect(find(root, '.announcement').textContent).toBe('0 selected');
  });

  it('keeps the focus on the row when the last entries leave with the action, and hands it back with the next ones', async () => {
    const { fixture, root, list } = await render();
    const rows = list.rows();
    fixture.debugElement
      .query(By.directive(ListToolbar))
      .injector.get(ListToolbar)
      .focusSelection();
    list.rows.set([]);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(root.querySelector('bx-list-toolbar'));
    list.rows.set(rows);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(root.querySelector('input[data-select-all]'));
  });

  it('catches the focus when it is lost after the selection has ended, until the person acts again', async () => {
    const { fixture, root, list } = await render();
    list.ids.set(['a']);
    fixture.detectChanges();
    const confirm = document.body.appendChild(document.createElement('button'));
    confirm.focus();
    list.ids.set([]);
    fixture.detectChanges();
    expect(document.activeElement).toBe(confirm);

    confirm.blur();
    await Promise.resolve();
    const all = find<HTMLInputElement>(root, 'input[data-select-all]');
    expect(document.activeElement).toBe(all);

    all.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    all.blur();
    await Promise.resolve();
    expect(document.activeElement).toBe(document.body);
    confirm.remove();
  });

  it.each([
    ['stays where the person has gone', '#search', '#search'],
    ['comes back when nobody has gone on', '', 'input[data-select-all]'],
    ['comes back when it got lost on the way', 'lost', 'input[data-select-all]'],
  ])('%s once an action has been answered', async (_, by, then) => {
    const { fixture, root } = await render();
    const toolbar = fixture.debugElement
      .query(By.directive(ListToolbar))
      .injector.get<ListToolbar>(ListToolbar);
    const confirm = document.body.appendChild(document.createElement('button'));
    confirm.focus();
    toolbar.hold();
    if (by) tabTo(find(root, '#search'));
    if (by === 'lost') find(root, '#search').blur();
    toolbar.returnToSelection();
    expect(document.activeElement).toBe(find(root, then));
    confirm.remove();
  });

  it('goes on from a control that has become hidden to the one in sight, as when a table becomes cards', async () => {
    const { fixture, root, list } = await render();
    const above = document.createElement('input');
    above.type = 'checkbox';
    above.dataset['selectAll'] = '';
    root.append(above);
    const inHead = find<HTMLInputElement>(root, 'thead input[data-select-all]');
    let cards = false;
    inHead.checkVisibility = () => !cards;
    above.checkVisibility = () => cards;

    list.ids.set(['a']);
    fixture.detectChanges();
    find<HTMLButtonElement>(root, '.clear button').click();
    fixture.detectChanges();
    expect(document.activeElement).toBe(inHead);

    cards = true;
    list.rows.update(rows => [...rows]);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(above);
  });

  it('does not hand the focus to another list of the page when its own is empty', async () => {
    const { fixture, root, list } = await render();
    const other = TestBed.createComponent(List);
    other.detectChanges();
    const both = document.body.appendChild(document.createElement('div'));
    both.append(root, other.nativeElement as HTMLElement);
    list.rows.set([]);
    fixture.detectChanges();
    fixture.debugElement
      .query(By.directive(ListToolbar))
      .injector.get(ListToolbar)
      .focusSelection();
    expect(document.activeElement).toBe(root.querySelector('bx-list-toolbar'));
    both.remove();
  });

  it('keeps the toasts above the bar on a phone and tells the page how high the bar is', async () => {
    const { fixture, root, list } = await render();
    const toasts = TestBed.inject(ToastService);
    const style = jest.spyOn(window, 'getComputedStyle');
    const box = jest
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(DOMRect.fromRect({ y: window.innerHeight - 64, width: 390, height: 64 }));
    try {
      style.mockReturnValue({ position: 'fixed', columnGap: '8px' } as CSSStyleDeclaration);
      list.ids.set(['a']);
      fixture.detectChanges();
      expect(root.querySelector('.bulk')).not.toBeNull();
      expect(toasts.clearance()).toBe(64);
      const height = (): string =>
        document.documentElement.style.getPropertyValue('--bx-list-bar-height');
      expect(height()).toBe('64px');
      list.ids.set([]);
      fixture.detectChanges();
      expect(toasts.clearance()).toBe(0);
      expect(height()).toBe('');

      style.mockReturnValue({ position: 'sticky', columnGap: '8px' } as CSSStyleDeclaration);
      list.ids.set(['a']);
      fixture.detectChanges();
      expect(toasts.clearance()).toBe(0);
    } finally {
      style.mockRestore();
      box.mockRestore();
    }
  });

  it.each(['keydown', 'pointerdown'])('leaves every %s to the page', async type => {
    const { root } = await render();
    const event = new Event(type, { bubbles: true, cancelable: true });
    find(root, '#search').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it.each([
    { ids: ['a'], english: '1 selected', plural: '1 zaznaczony' },
    { ids: ['a', 'b'], english: '2 selected', plural: '2 zaznaczone' },
    { ids: ['a', 'b', 'c', 'd', 'e'], english: '5 selected', plural: '5 zaznaczonych' },
  ])(
    'shows and announces "$plural" in the plural of the language after a change of the language',
    async ({ ids, english, plural }) => {
      const { fixture, root, list } = await render();
      const said = (): (string | undefined)[] =>
        ['.count', '.announcement'].map(part => find(root, part).textContent?.trim());
      list.ids.set(ids);
      fixture.detectChanges();
      expect(said()).toEqual([english, english]);
      TestBed.inject(TranslocoService).setTranslation({ admin: polish }, 'pl', { merge: true });
      await useLanguage('pl');
      fixture.detectChanges();
      expect(said()).toEqual([plural, plural]);
      expect(list.ids()).toEqual(ids);
    },
  );
});

describe('ListSelectAll', () => {
  it.each([
    { selected: 0, total: 0, checked: false, partly: false, disabled: true, asks: null },
    { selected: 0, total: 2, checked: false, partly: false, disabled: false, asks: true },
    { selected: 1, total: 2, checked: false, partly: true, disabled: false, asks: true },
    { selected: 2, total: 2, checked: true, partly: false, disabled: false, asks: false },
  ])(
    'says how much of the page is selected for $selected of $total and asks for the rest',
    async ({ selected, total, checked, partly, disabled, asks }) => {
      TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
      await useLanguage('en');
      TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
      const fixture = TestBed.createComponent(ListSelectAll);
      const asked: boolean[] = [];
      fixture.componentInstance.toggled.subscribe(value => asked.push(value));
      fixture.componentRef.setInput('selected', selected);
      fixture.componentRef.setInput('total', total);
      fixture.detectChanges();
      const box = find<HTMLInputElement>(fixture.nativeElement as HTMLElement, 'input');
      expect([box.checked, box.indeterminate, box.disabled]).toEqual([checked, partly, disabled]);
      expect(box.labels?.[0]?.textContent?.trim()).toBe('Select all on this page');
      expect(asked).toEqual([]);
      box.click();
      expect(asked).toEqual(asks === null ? [] : [asks]);
    },
  );
});

describe('ListToolbar: the result of an action', () => {
  const told = (): (readonly [string, string])[] =>
    TestBed.inject(ToastService)
      .toasts()
      .map(({ kind, message }) => [kind, message]);
  const report = (root: HTMLElement): HTMLElement => find(root, 'bx-list-report');

  it('is a toast when everything was changed, told once even when the toolbar comes back', async () => {
    const { fixture, root, list } = await render();
    list.result.set(result(false));
    fixture.detectChanges();
    expect(told()).toEqual([['success', '2 moved to the trash.']]);
    expect(root.querySelector('bx-list-report, .bulk')).toBeNull();

    const back = TestBed.createComponent(List);
    back.componentInstance.result.set(list.result());
    back.detectChanges();
    expect(told()).toHaveLength(1);

    list.result.set({ ...result(false), message: 'Ada and Ben are in the trash.' });
    fixture.detectChanges();
    expect(told()[1]).toEqual(['success', 'Ada and Ben are in the trash.']);
    list.result.set({ counts: NONE, rows: [] });
    fixture.detectChanges();
    expect(told()[2]).toEqual(['info', 'Nothing changed.']);
  });

  it('stands in the place of the bar when something was refused, with every reason, until it is closed', async () => {
    const { fixture, root, list } = await render();
    list.ids.set(['a', 'b']);
    fixture.detectChanges();
    find<HTMLButtonElement>(root, '[data-action="done"] button').focus();
    list.ids.set([]);
    list.result.set(result(true));
    fixture.detectChanges();

    expect(told()).toEqual([]);
    expect(find(report(root), '.summary').textContent).toBe('1 moved to the trash, 1 skipped.');
    expect(find(root, '[role="status"].announcement').textContent?.trim()).toBe(
      '1 moved to the trash, 1 skipped.',
    );
    expect(find(root, '.tools').classList.contains('covered')).toBe(true);
    const details = find<HTMLButtonElement>(report(root), '.details button');
    expect(document.activeElement).toBe(details);

    details.click();
    fixture.detectChanges();
    expect(
      [...find(report(root), 'dialog[open]').querySelectorAll('li')].map(row =>
        row.textContent?.replace(/\s+/g, ' ').trim(),
      ),
    ).toEqual(['Ben: Missing permission.']);

    find<HTMLButtonElement>(report(root), 'bx-button[data-touch] button').click();
    fixture.detectChanges();
    expect(root.querySelector('bx-list-report')).toBeNull();
    expect(find(root, '.tools').classList.contains('covered')).toBe(false);
    expect(document.activeElement).toBe(find(root, 'input[data-select-all]'));

    const back = TestBed.createComponent(List);
    back.componentInstance.result.set(list.result());
    back.detectChanges();
    expect((back.nativeElement as HTMLElement).querySelector('bx-list-report')).toBeNull();
  });

  it('is a report as well when everything was changed and there is a remark about an entry', async () => {
    const { fixture, root, list } = await render();
    const both = result(false);
    const detail = 'Ada is live, but its date is in 2036.';
    list.result.set({
      ...both,
      rows: both.rows.map(row => (row.id === 'a' ? { ...row, detail } : row)),
    });
    fixture.detectChanges();
    expect(told()).toEqual([]);
    expect(find(report(root), '.summary').textContent).toBe('2 moved to the trash.');
    const lines = find(report(root), '.lines');
    expect([...lines.querySelectorAll('li')].map(row => row.textContent?.trim())).toEqual([detail]);
    expect(lines.textContent).not.toContain('These entries were not changed');

    const message = 'Ada and Ben are in the trash. Ada has a date in 2036.';
    list.result.set({
      ...both,
      message,
      rows: [{ id: 'a', label: 'Ada', outcome: 'changed', detail }],
    });
    fixture.detectChanges();
    expect(find(report(root), '.summary').textContent).toBe(message);
    expect(find(root, '[role="status"].announcement').textContent).toBe(message);
  });

  it('leaves the filters free for a person who types there, and covers them for everybody else', async () => {
    const { fixture, root, list } = await render();
    const covered = (): boolean => find(root, '.tools').classList.contains('covered');
    find(root, '#search').focus();
    list.result.set(result(true));
    fixture.detectChanges();
    expect(covered()).toBe(false);
    expect(root.querySelector('.cover')).toBeNull();
    expect(report(root).classList.contains('aside')).toBe(true);
    expect(find(root, '[role="status"].announcement').textContent?.trim()).toBe(
      '1 moved to the trash, 1 skipped.',
    );
    // The button under the pointer stays where it is.
    find(report(root), '.details button').focus();
    fixture.detectChanges();
    expect(report(root).classList.contains('aside')).toBe(true);

    list.ids.set(['a']);
    fixture.detectChanges();
    expect(covered()).toBe(true);
    list.ids.set([]);
    list.result.set(result(true));
    fixture.detectChanges();
    expect(covered()).toBe(true);
    expect(report(root).classList.contains('aside')).toBe(false);
  });

  it('leaves the focus of a person who has gone on, and ends with the next selection', async () => {
    const { fixture, root, list } = await render();
    const search = find<HTMLInputElement>(root, '#search');
    search.focus();
    list.result.set(result(true));
    fixture.detectChanges();
    expect(report(root)).not.toBeNull();
    expect(document.activeElement).toBe(search);

    list.ids.set(['a']);
    fixture.detectChanges();
    expect(root.querySelector('bx-list-report')).toBeNull();
    expect(find(root, '.count').textContent).toBe('1 selected');
    list.ids.set([]);
    fixture.detectChanges();
    expect(root.querySelector('bx-list-report')).toBeNull();
  });
});

describe('fittingActions', () => {
  it.each([
    { name: 'all of them without a menu', widths: [100, 100], room: 208, more: 90, count: 2 },
    { name: 'fewer once the menu needs room', widths: [100, 100], room: 207, more: 90, count: 1 },
    { name: 'none on a narrow phone', widths: [180, 120], room: 150, more: 44, count: 0 },
    { name: 'everything before it is laid out', widths: [0, 0], room: 0, more: 0, count: 2 },
    { name: 'nothing to show', widths: [], room: 0, more: 44, count: 0 },
  ])('shows $name', ({ widths, room, more, count }) => {
    expect(fittingActions(widths, room, more, widths[0] === 0 ? 0 : 8)).toBe(count);
  });
});
