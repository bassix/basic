import { afterRenderEffect, ChangeDetectorRef, Component, input, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';

import { find } from '../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../testing/texts';
import { Badge } from '../badge/badge';
import { TIMEZONE } from '../format/timezone';
import { MenuButton } from '../menu-button/menu-button';

import { Table, type TableColumn, type TableRow, type TableSort } from './table';

const COLUMNS: readonly TableColumn[] = [
  { key: 'city', label: 'City', sortable: true },
  { key: 'population', label: 'Inhabitants', type: 'number', sortable: true },
  { key: 'updated', label: 'Updated', type: 'date', sortable: true },
  { key: 'note', label: 'Note' },
];

const ROWS: readonly TableRow[] = [
  { city: 'Köln', population: 1090000, updated: '2026-10-19T21:05:00Z', note: 'a' },
  { city: 'Dormagen', population: 64000, updated: '2026-10-20T08:15:00Z', note: 'b' },
  { city: 'Essen', population: 580000, updated: '2026-07-14T22:30:00Z', note: 'c' },
  { city: 'Dresden', population: 560000, updated: '2026-10-25T14:04:00Z', note: 'd' },
  { city: 'Bremen', population: 570000, updated: '2026-01-05T08:07:00Z', note: 'e' },
];

@Component({
  imports: [Table, Badge],
  template: `<ng-template #noteCell let-row let-card="card"
    ><em [attr.data-card]="card ?? false">{{ row['note'] }}!</em></ng-template
  ><ng-template #statusCell let-row><bx-badge>{{ row['status'] }}</bx-badge></ng-template
  ><bx-table
    [cellTemplates]="customCells() ? { note: noteCell, status: statusCell } : {}"
    caption="Large cities"
    [columns]="columns"
    [rows]="rows()"
    [striped]="striped()"
    [filterable]="filterable()"
    [pageSize]="pageSize()"
    [footer]="footer()"
    [link]="link()"
    [linkQueryParams]="linkQueryParams()"
    [cards]="cards()"
    [cardBreakpoint]="cardBreakpoint()"
    [columnSizing]="columnSizing()"
    emphasisKey="emphasis"
    [serverSort]="serverSort()"
    [additionalSorts]="additionalSorts()"
    (sortChange)="sortChange.set($event)"
    [selectable]="selectable()"
    [selectionDisabled]="selectionDisabled()"
    [selectedIds]="selectedIds()"
    (selectedIdsChange)="selectedIds.set($event)"
  />`,
})
class Host {
  public readonly customCells = signal(false);
  public columns: readonly TableColumn[] = COLUMNS;
  public readonly rows = signal<readonly TableRow[]>(ROWS);
  public readonly striped = signal(false);
  public readonly filterable = signal(false);
  public readonly pageSize = signal(0);
  public readonly footer = signal<TableRow | undefined>(undefined);
  public readonly link = signal<string | undefined>(undefined);
  public readonly linkQueryParams = signal<Record<string, string | number> | undefined>(undefined);
  public readonly cards = signal(false);
  public readonly cardBreakpoint = signal<'content' | 'lg'>('content');
  public readonly columnSizing = signal<'default' | 'content'>('default');
  public readonly additionalSorts = signal<readonly Pick<TableColumn, 'key' | 'label'>[]>([]);
  public readonly serverSort = signal<
    { key: string; direction: 'ascending' | 'descending' } | undefined
  >(undefined);
  public readonly sortChange = signal<
    { key: string; direction: 'ascending' | 'descending' } | undefined
  >(undefined);
  public readonly selectable = signal(false);
  public readonly selectionDisabled = signal(false);
  public readonly selectedIds = signal<readonly string[]>([]);
}

interface Rendered {
  fixture: ComponentFixture<Host>;
  host: Host;
  root: HTMLElement;
  update: () => Promise<void>;
}

async function render(timeZone?: string): Promise<Rendered> {
  TestBed.configureTestingModule({
    imports: [Host],
    providers: [
      provideCoreTexts(),
      provideRouter([]),
      ...(timeZone === undefined ? [] : [{ provide: TIMEZONE, useValue: timeZone }]),
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  return {
    fixture,
    host: fixture.componentInstance,
    root: fixture.nativeElement as HTMLElement,
    update: async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    },
  };
}

const cities = (root: HTMLElement): string[] =>
  Array.from(root.querySelectorAll('tbody th')).map(row => row.textContent?.trim() ?? '');
const header = (root: HTMLElement, label: string): HTMLElement => {
  const cell = Array.from(root.querySelectorAll<HTMLElement>('thead th')).find(item =>
    item.textContent?.includes(label),
  );

  if (!cell) {
    throw new Error(`no header ${label}`);
  }

  return cell;
};
const press = async (rendered: Rendered, label: string): Promise<void> => {
  find<HTMLButtonElement>(header(rendered.root, label), 'button').click();
  await rendered.update();
};
const status = (root: HTMLElement): string => find(root, '[role="status"]').textContent ?? '';

it('keeps an ordinary table free of editorial sizing and card-heading attributes', async () => {
  const { root } = await render();
  expect(root.querySelector('.table')?.hasAttribute('data-card-breakpoint')).toBe(false);
  expect(root.querySelectorAll('th[data-width], .card-actions')).toHaveLength(0);
  expect(root.querySelectorAll('input[disabled]')).toHaveLength(0);
});

it('puts compact actions in a card heading once and disables selection without removing its columns', async () => {
  const { host, root, update } = await render();
  host.columns = [
    { key: 'city', label: 'City' },
    { key: 'note', label: 'Actions', type: 'action', width: 'menu', cardHeading: true },
  ];
  host.cards.set(true);
  host.cardBreakpoint.set('lg');
  host.selectable.set(true);
  host.selectionDisabled.set(true);
  await update();
  expect(root.querySelector('th[data-width="menu"]')).not.toBeNull();
  expect(root.querySelector('.table')?.getAttribute('data-card-breakpoint')).toBe('lg');
  expect(root.querySelectorAll('.cards .card-actions')).toHaveLength(ROWS.length);
  expect(root.querySelectorAll('.cards .facts .fact')).toHaveLength(0);
  expect(
    [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].every(
      input => input.disabled || input.getAttribute('aria-disabled') === 'true',
    ),
  ).toBe(true);
});

/** Stands above the table and takes the focus once the list has changed, as the toolbar of a list does. */
@Component({ selector: 'bx-above', template: '' })
class Above {
  public readonly rows = input.required<unknown>();
  public readonly next = input.required<HTMLElement | null>();

  constructor() {
    afterRenderEffect(() => {
      this.rows();
      this.next()?.focus();
    });
  }
}

@Component({
  imports: [Above, Table, MenuButton],
  template: `<ng-template #actions let-row
      ><bx-menu-button icon="more_vert" label="Actions" placement="auto"
        ><button type="button" role="menuitem" tabindex="-1" (click)="reached.push(row['city'])">
          Act
        </button></bx-menu-button
      ><input class="own" type="checkbox" aria-label="Of the project" /><button class="direct" type="button" (click)="reached.push(row['city'])">Act</button></ng-template
    ><bx-above [rows]="rows()" [next]="next()" /><bx-table
      caption="Large cities"
      [cards]="true"
      [link]="link()"
      [selectable]="selectable()"
      [columns]="columns"
      [rows]="rows()"
      [cellTemplates]="{ note: actions }"
    /><button id="beside" type="button">Beside</button>`,
})
class RowActions {
  public readonly columns: readonly TableColumn[] = [
    { key: 'city', label: 'City' },
    { key: 'note', label: 'Actions', type: 'action' },
  ];
  public readonly rows = signal<readonly TableRow[]>(
    ROWS.map(row => {
      const city = String(row['city']);
      return { ...row, selectionId: city, name: city, href: '/' + city };
    }),
  );
  public readonly selectable = signal(true);
  public readonly link = signal<string | undefined>('href');
  public readonly reached: unknown[] = [];
  public readonly next = signal<HTMLElement | null>(null);
}

/** A browser hides an open popover that leaves the page, also when it comes back at once. jsdom has no such layer. */
function hideOnceRemoved(menu: HTMLElement): void {
  const rows = new MutationObserver(() => undefined);
  rows.observe(menu.closest('tbody') as Node, { childList: true });
  const matches = menu.matches.bind(menu);
  let removed = false;
  menu.showPopover = () => undefined;
  jest.spyOn(menu, 'matches').mockImplementation((selector: string) => {
    if (selector !== ':popover-open') return matches(selector);
    for (const record of rows.takeRecords())
      removed ||= [...record.removedNodes].some(node => node.contains(menu));
    return !removed;
  });
}

describe('Table with actions in its rows, when the list changes', () => {
  async function open(view: string) {
    TestBed.configureTestingModule({
      imports: [RowActions],
      providers: [provideCoreTexts(), provideRouter([])],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(RowActions);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    document.body.append(root);
    const rows = view === 'cards' ? '.cards > li' : 'tbody > tr';
    return {
      host: fixture.componentInstance,
      root,
      row: (city: string): HTMLElement => {
        const found = [...root.querySelectorAll<HTMLElement>(rows)].find(
          item => item.querySelector('.row-link')?.textContent?.trim() === city,
        );
        if (!found) throw new Error('no row ' + city);
        return found;
      },
      change: (keep: (city: unknown) => boolean): void => {
        fixture.componentInstance.rows.update(items => items.filter(item => keep(item['city'])));
        fixture.detectChanges();
      },
      swap: (): void => {
        fixture.componentInstance.rows.update(([first, second, ...rest]) =>
          first && second ? [second, first, ...rest] : [],
        );
        fixture.detectChanges();
      },
      redraw: () => fixture.detectChanges(),
    };
  }
  afterEach(() => document.body.replaceChildren());

  it.each(['table', 'cards'])('keeps an open menu with its entry (%s)', async view => {
    const { host, row, change, redraw } = await open(view);
    const trigger = find<HTMLButtonElement>(row('Essen'), '.trigger');
    trigger.click();
    redraw();
    change(city => city !== 'Köln');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(row('Essen').contains(trigger)).toBe(true);
    find<HTMLButtonElement>(row('Essen'), '[role=menuitem]').click();
    expect(host.reached).toEqual(['Essen']);
  });

  it.each(['table', 'cards'])('keeps the focus with its entry (%s)', async view => {
    const { host, row, change } = await open(view);
    find(row('Essen'), '.direct').focus();
    change(city => city !== 'Köln');
    expect(row('Essen').contains(document.activeElement)).toBe(true);
    (document.activeElement as HTMLElement).click();
    expect(host.reached).toEqual(['Essen']);
  });

  it.each([
    ['table', 'Essen', 'Dresden'],
    ['cards', 'Essen', 'Dresden'],
    ['table', 'Bremen', 'Dresden'],
  ])(
    'closes the menu with its entry and names the entry that stands there then (%s, %s)',
    async (view, gone, next) => {
      const { host, root, row, change, redraw } = await open(view);
      find<HTMLButtonElement>(row(gone), '.trigger').click();
      redraw();
      find(row(gone), '[role=menuitem]').focus();
      change(city => city !== gone);
      expect(root.querySelector('[aria-expanded=true]')).toBeNull();
      // Not on an action: the person may be about to press a key for the entry that has gone.
      expect(document.activeElement).toBe(find(row(next), 'input'));
      expect(host.reached).toEqual([]);
    },
  );

  it.each(['Köln', 'Dormagen'])('keeps the focus in %s when two rows change places', async city => {
    const { row, swap } = await open('table');
    const button = find(row(city), '.direct');
    button.focus();
    swap();
    expect(row(city).contains(button)).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  // Of two neighbours that change places the second leaves the page for a moment, and the first stays where it is.
  it.each([
    ['Köln', 'true'],
    ['Dormagen', 'false'],
  ])(
    'knows when a change of places has hidden the open menu (%s, open: %s)',
    async (city, stays) => {
      const { row, swap, redraw } = await open('table');
      const trigger = find<HTMLButtonElement>(row(city), '.trigger');
      const menu = find(row(city), '[role=menu]');
      trigger.click();
      redraw();
      const item = find(menu, '[role=menuitem]');
      item.focus();
      hideOnceRemoved(menu);
      swap();
      redraw();
      expect(trigger.getAttribute('aria-expanded')).toBe(stays);
      expect(document.activeElement).toBe(stays === 'true' ? item : trigger);
    },
  );

  it.each([
    ['href', '.row-link'],
    [undefined, null],
  ])(
    'takes the link of the entry and no checkbox of the project (link: %s)',
    async (link, next) => {
      const { host, row, change, redraw } = await open('table');
      find(row('Dresden'), '.direct').focus();
      host.selectable.set(false);
      redraw();
      const last = find(document, 'tbody > tr:last-child');
      host.link.set(link);
      redraw();
      change(city => city !== 'Dresden');
      expect(document.activeElement).toBe(next ? find(last, next) : document.body);
    },
  );

  it('leaves the focus alone when it is not in the row that goes', async () => {
    const { root, change } = await open('table');
    const beside = find(root, '#beside');
    beside.focus();
    change(city => city !== 'Essen');
    expect(document.activeElement).toBe(beside);
    beside.blur();
    change(city => city !== 'Köln');
    expect(document.activeElement).toBe(document.body);
  });

  it('leaves the focus where the toolbar has put it once the entry has gone', async () => {
    const { host, root, row, change } = await open('table');
    find(row('Essen'), '.direct').focus();
    host.next.set(find(root, '#beside'));
    change(city => city !== 'Essen');
    expect(document.activeElement).toBe(find(root, '#beside'));
  });

  it('knows a row without an id by its place only', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation();
    const { host, update, root } = await render();
    const first = find(root, 'tbody tr');
    host.rows.set(ROWS.slice(1));
    await update();
    expect(find(root, 'tbody tr')).toBe(first);
    expect(first.textContent).toContain('Dormagen');
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('Table', () => {
  it('gives a cards table the width its columns need, so the region scrolls instead of squeezing the first column', async () => {
    const { host, root, update } = await render();
    const tableHost = find(root, 'bx-table');

    expect(tableHost.style.getPropertyValue('--bx-table-min')).toBe('');
    host.cards.set(true);
    await update();
    // Large cities: the first column 5rem, two number columns and the date column w-40 (10rem each), the note column 10rem
    const expected =
      5 + COLUMNS.slice(1).reduce((sum, column) => sum + (column.type === 'badge' ? 13 : 10), 0);

    expect(tableHost.style.getPropertyValue('--bx-table-min')).toBe(`${String(expected)}rem`);
    expect(find(root, '.table').hasAttribute('data-stacked')).toBe(false); // wide enough: no observer in jsdom
    host.columnSizing.set('content');
    await update();
    expect(tableHost.style.getPropertyValue('--bx-table-min')).toBe('');
  });

  it('keeps the cards of a table that needs more room than it has, until the room is there', async () => {
    const view = document.defaultView;
    if (!view) throw new Error('missing browser view');
    const original = Object.getOwnPropertyDescriptor(view, 'ResizeObserver');
    let notify = (_width: number): void => undefined;
    class FakeResizeObserver {
      constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
        notify = width => callback([{ contentRect: { width } }]);
      }

      public observe = jest.fn();
      public disconnect = jest.fn();
    }
    Object.defineProperty(view, 'ResizeObserver', {
      configurable: true,
      value: FakeResizeObserver,
    });
    jest
      .spyOn(view, 'getComputedStyle')
      .mockReturnValue({ fontSize: '16px' } as CSSStyleDeclaration);

    try {
      const { host, root, update } = await render();
      // 4 columns of 10rem and a 14rem first column: more than the 51rem switch
      host.columns = [
        { key: 'city', label: 'City' },
        ...['a', 'b', 'c', 'd', 'e', 'f'].map(key => ({ key, label: key, type: 'text' as const })),
      ];
      host.cards.set(true);
      await update();
      notify(52 * 16);
      await update();
      expect(find(root, '.table').hasAttribute('data-stacked')).toBe(true);
      notify(70 * 16);
      await update();
      expect(find(root, '.table').hasAttribute('data-stacked')).toBe(false);
    } finally {
      jest.restoreAllMocks();
      if (original) Object.defineProperty(view, 'ResizeObserver', original);
      else Reflect.deleteProperty(view, 'ResizeObserver');
    }
  });

  it('shows a sort select above the cards of a table with sortable columns and sorts with it', async () => {
    const { host, root, update } = await render();

    expect(root.querySelector('.card-sort')).toBeNull();
    host.cards.set(true);
    await update();
    const select = find<HTMLSelectElement>(root, '.card-sort select');

    expect(Array.from(select.options).map(option => option.value)).toContain('city|ascending');
    select.value = 'population|descending';
    select.dispatchEvent(new Event('change'));
    await update();
    expect(find(root, '.cards li').textContent).toContain('Köln');
  });

  it('reports the card select as one server request and follows the order the parent accepts', async () => {
    const { fixture, host, root, update } = await render();
    host.cards.set(true);
    host.serverSort.set({ key: 'city', direction: 'ascending' });
    await update();
    const table = fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
    const requests = jest.fn();
    table.sortChange.subscribe(requests);

    const select = find<HTMLSelectElement>(root, '.card-sort select');
    select.value = 'population|descending';
    select.dispatchEvent(new Event('change'));
    await update();

    expect(requests.mock.calls).toEqual([[{ key: 'population', direction: 'descending' }]]);
    expect(host.serverSort()).toEqual({ key: 'city', direction: 'ascending' });
    expect(cities(root)).toEqual(['Köln', 'Dormagen', 'Essen', 'Dresden', 'Bremen']);

    host.serverSort.set({ key: 'population', direction: 'descending' });
    host.rows.set([...ROWS].reverse());
    await update();

    expect(select.value).toBe('population|descending');
    expect(header(root, 'Inhabitants').getAttribute('aria-sort')).toBe('descending');
    expect(header(root, 'City').getAttribute('aria-sort')).toBe('none');
    expect(cities(root)).toEqual(['Bremen', 'Dresden', 'Essen', 'Dormagen', 'Köln']);
    expect(requests.mock.calls).toEqual([[{ key: 'population', direction: 'descending' }]]);
  });

  it('requests an additional server sort without a displayed column and follows the parent order', async () => {
    const { fixture, host, root, update } = await render();
    host.cards.set(true);
    host.additionalSorts.set([{ key: 'rank', label: 'Rank' }]);
    host.serverSort.set({ key: 'city', direction: 'ascending' });
    await update();

    const select = find<HTMLSelectElement>(root, '.card-sort select');
    expect(
      Array.from(select.options)
        .filter(option => option.value.startsWith('rank|'))
        .map(option => [option.value, option.label]),
    ).toEqual([
      ['rank|ascending', 'Rank, ascending'],
      ['rank|descending', 'Rank, descending'],
    ]);
    expect(
      Array.from(root.querySelectorAll('thead th')).filter(cell =>
        cell.textContent?.includes('Rank'),
      ),
    ).toHaveLength(0);

    const table = fixture.debugElement.query(By.directive(Table)).injector.get(Table);
    const requests: TableSort[] = [];
    const subscription = table.sortChange.subscribe(sort => requests.push(sort));
    try {
      select.value = 'rank|descending';
      select.dispatchEvent(new Event('change'));
      await update();

      expect(requests).toEqual([{ key: 'rank', direction: 'descending' }]);
      expect(host.serverSort()).toEqual({ key: 'city', direction: 'ascending' });
      expect(host.rows()).toEqual(ROWS);
      expect(cities(root)).toEqual(['Köln', 'Dormagen', 'Essen', 'Dresden', 'Bremen']);
      expect(
        Array.from(root.querySelectorAll('.cards .card-title')).map(title =>
          title.textContent?.trim(),
        ),
      ).toEqual(['Köln', 'Dormagen', 'Essen', 'Dresden', 'Bremen']);

      host.serverSort.set({ key: 'rank', direction: 'descending' });
      host.rows.set([...ROWS].reverse());
      await update();

      expect(select.value).toBe('rank|descending');
      expect(cities(root)).toEqual(['Bremen', 'Dresden', 'Essen', 'Dormagen', 'Köln']);
      expect(
        Array.from(root.querySelectorAll('.cards .card-title')).map(title =>
          title.textContent?.trim(),
        ),
      ).toEqual(['Bremen', 'Dresden', 'Essen', 'Dormagen', 'Köln']);
      expect(requests).toEqual([{ key: 'rank', direction: 'descending' }]);
    } finally {
      subscription.unsubscribe();
    }
  });

  it('keeps content sizing opt-in for both ordinary and cards tables', async () => {
    const { host, root, update } = await render();
    const scroll = find(root, '.scroll');
    expect(scroll.getAttribute('data-sizing')).toBe('default');
    host.columnSizing.set('content');
    await update();
    expect(scroll.getAttribute('data-sizing')).toBe('content');
    host.cards.set(true);
    await update();
    expect(scroll.hasAttribute('data-cards')).toBe(true);
    expect(scroll.getAttribute('data-sizing')).toBe('content');
  });

  it('marks only opted-in columns as wide in the header, rows and footer', async () => {
    const { host, root, update } = await render();
    expect(root.querySelector('[data-wide]')).toBeNull();
    host.cards.set(true);
    host.columns = COLUMNS.map(column => ({ ...column, wide: column.key === 'note' }));
    host.footer.set({ city: 'Total', note: 'Long supporting text' });
    await update();

    expect(header(root, 'Note').hasAttribute('data-wide')).toBe(true);
    expect(header(root, 'Inhabitants').hasAttribute('data-wide')).toBe(false);
    expect(root.querySelectorAll('tbody td[data-wide]')).toHaveLength(ROWS.length);
    expect(find(root, 'tfoot td[data-wide]').textContent.trim()).toBe('Long supporting text');
  });

  it('supplies the row and card flag to a cell template in both views', async () => {
    const { host, root, update } = await render();
    host.customCells.set(true);
    host.cards.set(true);
    await update();
    expect(root.querySelector('tbody em')?.textContent).toBe('a!');
    expect(root.querySelector('.cards em')?.textContent).toBe('a!');
    expect(find(root, 'tbody em').getAttribute('data-card')).toBe('false');
    expect(find(root, '.cards em').getAttribute('data-card')).toBe('true');
  });

  it('keeps custom badges without timestamps inside the table sizing scope', async () => {
    // Jest strips component styles; retain emulated scoping to check the custom-template boundary.
    TestBed.overrideComponent(Table, { set: { styles: [':host { display: block; }'] } });
    const { host, root, update } = await render();
    host.customCells.set(true);
    host.columnSizing.set('content');
    host.cards.set(true);
    host.columns = [
      { key: 'city', label: 'Recipient', wide: true },
      { key: 'status', label: 'Status', type: 'badge' },
    ];
    host.rows.set([
      { city: 'Erased recipient', status: 'Not sent' },
      { city: 'Internal', status: 'Test mode' },
    ]);
    await update();

    const cell = find(root, 'tbody td[data-type="badge"]');
    const content = find(cell, '.cell-content');
    const badge = find(content, 'bx-badge');
    const scope = cell.getAttributeNames().find(name => name.startsWith('_ngcontent-'));
    expect(scope).toBeDefined();
    expect(content.getAttributeNames()).toContain(scope);
    expect(badge.getAttributeNames()).not.toContain(scope);
    expect(
      Array.from(root.querySelectorAll('tbody td bx-badge'), item => item.textContent.trim()),
    ).toEqual(['Not sent', 'Test mode']);
  });

  it('keeps server order and mirrors controlled current-page selection in rows and cards', async () => {
    const { host, root, update } = await render();
    expect(root.querySelector('input[type="checkbox"]')).toBeNull();
    host.rows.set(ROWS.slice(0, 2).map((row, index) => ({ ...row, selectionId: `id-${index}` })));
    host.serverSort.set({ key: 'city', direction: 'ascending' });
    host.selectable.set(true);
    host.cards.set(true);
    await update();
    expect(cities(root)).toEqual(['Köln', 'Dormagen']);
    const firstCard = find<HTMLInputElement>(root, '.cards input[type="checkbox"]');
    const target = find<HTMLLabelElement>(root, '.cards .card-select');
    expect(firstCard.labels?.[0]).toBe(target);
    target.click();
    await update();
    expect(host.selectedIds()).toEqual(['id-0']);
    expect(find<HTMLInputElement>(root, 'thead input[type="checkbox"]').indeterminate).toBe(true);
    expect(find<HTMLInputElement>(root, 'tbody input[type="checkbox"]').checked).toBe(true);
    const all = find<HTMLInputElement>(root, 'thead input[type="checkbox"]');
    expect(all.labels?.length).toBe(1);
    expect(find<HTMLInputElement>(root, 'tbody input[type="checkbox"]').labels?.length).toBe(1);
    all.checked = true;
    all.dispatchEvent(new Event('change'));
    await update();
    expect(host.selectedIds()).toEqual(['id-0', 'id-1']);
    expect(root.querySelectorAll('.cards input:checked')).toHaveLength(2);
    find<HTMLButtonElement>(header(root, 'City'), 'button').click();
    await update();
    expect(host.sortChange()).toEqual({ key: 'city', direction: 'descending' });
    expect(cities(root)).toEqual(['Köln', 'Dormagen']);
  });

  async function selectableRows(): Promise<Rendered> {
    const view = await render();
    view.host.rows.set(
      ROWS.slice(0, 3).map((row, index) => ({ ...row, selectionId: `id-${index}` })),
    );
    view.host.selectable.set(true);
    await view.update();
    return view;
  }

  it('accumulates three clicks before the page returns the selection', async () => {
    const { host, root } = await selectableRows();
    for (const box of root.querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]'))
      box.click();
    expect(host.selectedIds()).toEqual(['id-0', 'id-1', 'id-2']);
  });

  it('honours an external clear before the last click was rendered', async () => {
    const { host, root, update } = await selectableRows();
    find<HTMLInputElement>(root, 'tbody input').click();
    host.selectedIds.set([]);
    await update();
    find<HTMLInputElement>(root, 'tbody tr:nth-child(2) input').click();
    expect(host.selectedIds()).toEqual(['id-1']);
  });

  it('discards pending rows when the page changes and the parent keeps its original empty selection', async () => {
    const { host, root, update } = await selectableRows();
    const empty = host.selectedIds();
    find<HTMLInputElement>(root, 'tbody input').click();
    host.selectedIds.set(empty);
    host.rows.set([{ city: 'Berlin', selectionId: 'new' }]);
    await update();
    find<HTMLInputElement>(root, 'tbody input').click();
    expect(host.selectedIds()).toEqual(['new']);
  });

  it('builds page selection on the last row click', async () => {
    const { host, root } = await selectableRows();
    find<HTMLInputElement>(root, 'tbody tr:nth-child(3) input').click();
    find<HTMLInputElement>(root, 'thead input').click();
    expect(host.selectedIds()).toEqual(['id-2', 'id-0', 'id-1']);
  });

  it('keeps the IDs of other pages when selecting and deselecting the visible page', async () => {
    const { host, root, update } = await render();
    host.rows.set(ROWS.slice(0, 3).map((row, index) => ({ ...row, selectionId: `id-${index}` })));
    host.pageSize.set(2);
    host.selectable.set(true);
    host.selectedIds.set(['id-2']);
    await update();

    const all = find<HTMLInputElement>(root, 'thead input[type="checkbox"]');
    expect(all.checked).toBe(false);
    expect(all.indeterminate).toBe(false);

    all.checked = true;
    all.dispatchEvent(new Event('change'));
    await update();
    expect(host.selectedIds()).toEqual(['id-2', 'id-0', 'id-1']);
    expect(all.checked).toBe(true);
    expect(all.indeterminate).toBe(false);

    all.checked = false;
    all.dispatchEvent(new Event('change'));
    await update();
    expect(host.selectedIds()).toEqual(['id-2']);
    expect(all.checked).toBe(false);
    expect(all.indeterminate).toBe(false);

    find<HTMLButtonElement>(root, 'nav button:last-of-type').click();
    await update();
    expect(cities(root)).toEqual(['Essen']);
    expect(find<HTMLInputElement>(root, 'tbody input[type="checkbox"]').checked).toBe(true);
    expect(find<HTMLInputElement>(root, 'thead input[type="checkbox"]').checked).toBe(true);
    expect(find<HTMLInputElement>(root, 'thead input[type="checkbox"]').indeterminate).toBe(false);
    expect(host.selectedIds()).toEqual(['id-2']);
  });

  it('deselects one row and keeps the header in sync with the remaining selection', async () => {
    const { host, root, update } = await render();
    host.rows.set(ROWS.slice(0, 2).map((row, index) => ({ ...row, selectionId: `id-${index}` })));
    host.selectable.set(true);
    host.selectedIds.set(['id-0', 'id-1']);
    await update();

    const all = find<HTMLInputElement>(root, 'thead input[type="checkbox"]');
    const first = find<HTMLInputElement>(root, 'tbody input[type="checkbox"]');
    expect(first.checked).toBe(true);
    expect(all.checked).toBe(true);
    first.checked = false;
    first.dispatchEvent(new Event('change'));
    await update();
    expect(host.selectedIds()).toEqual(['id-1']);
    expect(all.checked).toBe(false);
    expect(all.indeterminate).toBe(true);
  });

  it('selects the page above the cards with the three states of the head of the table', async () => {
    const { host, root, update } = await render();
    host.rows.set(ROWS.slice(0, 2).map((row, index) => ({ ...row, selectionId: `id-${index}` })));
    host.selectable.set(true);
    await update();
    expect(root.querySelector('.card-head')).toBeNull();
    host.cards.set(true);
    await update();

    const all = find<HTMLInputElement>(root, '.card-head > :first-child input');
    expect(all.labels?.[0]?.textContent?.trim()).toBe('Select all on this page');
    expect(find(root, 'thead input').getAttribute('aria-label')).toBe('Select all on this page');
    find<HTMLInputElement>(root, '.cards input').click();
    await update();
    expect([all.checked, all.indeterminate]).toEqual([false, true]);
    all.click();
    await update();
    expect(host.selectedIds()).toEqual(['id-0', 'id-1']);
    expect([all.checked, all.indeterminate]).toEqual([true, false]);
    all.click();
    await update();
    expect(host.selectedIds()).toEqual([]);
  });

  it('holds both controls of the page back while an action runs, without taking their focus', async () => {
    const { host, root, update } = await render();
    host.rows.set(ROWS.slice(0, 2).map((row, index) => ({ ...row, selectionId: `id-${index}` })));
    host.selectable.set(true);
    host.cards.set(true);
    host.selectionDisabled.set(true);
    await update();

    const controls = [...root.querySelectorAll<HTMLInputElement>('input[data-select-all]')];
    expect(controls.map(all => all.closest('thead, .card-head')?.localName)).toEqual([
      'thead',
      'div',
    ]);
    for (const all of controls) {
      expect([all.disabled, all.getAttribute('aria-disabled')]).toEqual([false, 'true']);
      all.click();
      await update();
      expect(all.checked).toBe(false);
      expect(host.selectedIds()).toEqual([]);
    }
  });

  it('emits a new array instead of changing a frozen controlled selection', async () => {
    const { host, root, update } = await render();
    host.rows.set(ROWS.slice(0, 2).map((row, index) => ({ ...row, selectionId: `id-${index}` })));
    host.selectable.set(true);
    const frozen = Object.freeze(['id-1']);
    host.selectedIds.set(frozen);
    await update();

    const first = find<HTMLInputElement>(root, 'tbody input[type="checkbox"]');
    first.checked = true;
    first.dispatchEvent(new Event('change'));
    await update();
    expect(frozen).toEqual(['id-1']);
    expect(host.selectedIds()).toEqual(['id-1', 'id-0']);
    expect(host.selectedIds()).not.toBe(frozen);
  });

  it('emits nothing and keeps the controlled IDs while the selection is disabled', async () => {
    const rendered = await render();
    const { host, root, update } = rendered;
    host.rows.set(ROWS.slice(0, 2).map((row, index) => ({ ...row, selectionId: `id-${index}` })));
    host.selectable.set(true);
    host.selectedIds.set(['id-1']);
    await update();

    const table = rendered.fixture.debugElement.query(By.directive(Table)).injector.get(Table);
    const emitted: (readonly string[])[] = [];
    table.selectedIdsChange.subscribe(ids => {
      emitted.push(ids);
    });
    host.selectionDisabled.set(true);
    await update();

    const all = find<HTMLInputElement>(root, 'thead input[type="checkbox"]');
    all.checked = true;
    all.dispatchEvent(new Event('change'));
    const first = find<HTMLInputElement>(root, 'tbody input[type="checkbox"]');
    first.checked = true;
    first.dispatchEvent(new Event('change'));
    await update();
    expect(emitted).toHaveLength(0);
    expect(host.selectedIds()).toEqual(['id-1']);
  });

  describe('structure', () => {
    it('is a table with a caption, column headers, row headers in the first column and one row per entry', async () => {
      const { root } = await render();

      expect(find(root, 'caption').textContent?.trim()).toBe('Large cities');
      expect(
        Array.from(root.querySelectorAll('thead th')).map(th => th.getAttribute('scope')),
      ).toEqual(['col', 'col', 'col', 'col']);
      expect(cities(root)).toEqual(['Köln', 'Dormagen', 'Essen', 'Dresden', 'Bremen']);
      expect(root.querySelectorAll('tbody th[scope="row"]')).toHaveLength(5);
      expect(root.querySelectorAll('tbody tr:first-child td')).toHaveLength(3);
    });

    it('links the row header to the address of the row when asked, so Tab and Enter open a row', async () => {
      const rendered = await render();

      expect(rendered.root.querySelector('tbody a')).toBeNull();
      rendered.host.rows.set(ROWS.map(row => ({ ...row, href: `/cities/${String(row['city'])}` })));
      rendered.host.link.set('href');
      await rendered.update();

      const links = Array.from(rendered.root.querySelectorAll('tbody th[scope="row"] > a'));

      expect(links.map(link => [link.textContent?.trim(), link.getAttribute('href')])).toEqual(
        ROWS.map(row => [row['city'], `/cities/${encodeURIComponent(String(row['city']))}`]),
      );
      expect(rendered.root.querySelectorAll('tbody td a')).toHaveLength(0);
      rendered.host.cards.set(true);
      rendered.host.linkQueryParams.set({ status: 'read', page: 2 });
      await rendered.update();
      expect(find<HTMLAnchorElement>(rendered.root, 'tbody th a').getAttribute('href')).toBe(
        '/cities/K%C3%B6ln?status=read&page=2',
      );
      expect(find<HTMLAnchorElement>(rendered.root, '.cards .row-link').getAttribute('href')).toBe(
        '/cities/K%C3%B6ln?status=read&page=2',
      );
    });

    it('scrolls sideways in a focusable region that has the name of the table (the responsive pattern)', async () => {
      const { root } = await render();
      const region = find(root, '[role="region"]');

      expect(region.getAttribute('tabindex')).toBe('0');
      expect(region.getAttribute('aria-label')).toBe('Large cities');
      expect(region.contains(find(root, 'table'))).toBe(true);
    });

    it('is plain by default and striped on request', async () => {
      const { host, root, update } = await render();

      expect(find(root, 'table').hasAttribute('data-striped')).toBe(false);
      host.striped.set(true);
      await update();
      expect(find(root, 'table').hasAttribute('data-striped')).toBe(true);
    });

    it('adds a footer row with the same columns', async () => {
      const { host, root, update } = await render();

      expect(root.querySelector('tfoot')).toBeNull();
      host.footer.set({ city: 'Total', population: 6400000 });
      await update();
      const cells = Array.from(root.querySelectorAll('tfoot tr > *'));

      expect(cells).toHaveLength(4);
      expect(cells[0]?.tagName).toBe('TH');
      expect(cells[0]?.textContent?.trim()).toBe('Total');
      expect(cells[1]?.textContent?.trim()).toBe('6,400,000');
      expect(cells[3]?.textContent?.trim()).toBe('');
    });

    it('aligns numbers at the right and marks the type of each cell', async () => {
      const { root } = await render();

      expect(header(root, 'Inhabitants').getAttribute('data-type')).toBe('number');
      expect(find(root, 'tbody tr td').getAttribute('data-type')).toBe('number');
    });

    it('shows a row of text when there is nothing to show, spanning all columns', async () => {
      const { host, root, update } = await render();

      host.rows.set([]);
      await update();
      const cell = find(root, 'tbody td');

      expect(cell.getAttribute('colspan')).toBe('4');
      expect(cell.textContent).toBe('No rows to show.');
    });
  });

  describe('dates and numbers', () => {
    it('shows numbers and UTC timestamps in the active language and in Berlin, with a time element', async () => {
      const { root } = await render();
      const row = find(root, 'tbody tr:nth-child(4)');
      const [population, updated] = Array.from(row.querySelectorAll('td'));

      expect(population?.textContent?.trim()).toBe('560,000');
      expect(updated?.textContent?.trim()).toBe('25/10/2026, 15:04');
      expect(find(updated as HTMLElement, 'time').getAttribute('datetime')).toBe(
        '2026-10-25T14:04:00Z',
      );
    });

    it('follows the language: German writes 560.000 and 25.10.2026, 15:04', async () => {
      const { root, update } = await render();

      await useLanguage('de');
      await update();
      const row = find(root, 'tbody tr:nth-child(4)');

      expect(Array.from(row.querySelectorAll('td')).map(td => td.textContent?.trim())).toEqual([
        '560.000',
        '25.10.2026, 15:04',
        'd',
      ]);
    });

    it('shows the time zone that the application provides', async () => {
      const { root } = await render('UTC');

      expect(find(root, 'tbody tr:nth-child(4) time').textContent).toBe('25/10/2026, 14:04');
    });
  });

  describe('sorting', () => {
    it('sets aria-sort only on sortable columns, none until one is chosen', async () => {
      const { root } = await render();

      expect(header(root, 'City').getAttribute('aria-sort')).toBe('none');
      expect(header(root, 'Inhabitants').getAttribute('aria-sort')).toBe('none');
      expect(header(root, 'Note').hasAttribute('aria-sort')).toBe(false);
      expect(header(root, 'Note').querySelector('button')).toBeNull();
    });

    it('puts a real button in the header cell of a sortable column, in the tab order', async () => {
      const { root } = await render();
      const button = find<HTMLButtonElement>(header(root, 'City'), 'button');

      expect(button.type).toBe('button');
      expect(button.disabled).toBe(false);
      expect(button.tabIndex).toBe(0);
      expect(button.textContent?.trim()).toBe('City');
    });

    it('sorts text with the rules of the language, ascending then descending, and sets aria-sort', async () => {
      const rendered = await render();
      const { root } = rendered;

      await press(rendered, 'City');
      expect(header(root, 'City').getAttribute('aria-sort')).toBe('ascending');
      expect(cities(root)).toEqual(['Bremen', 'Dormagen', 'Dresden', 'Essen', 'Köln']);

      await press(rendered, 'City');
      expect(header(root, 'City').getAttribute('aria-sort')).toBe('descending');
      expect(cities(root)).toEqual(['Köln', 'Essen', 'Dresden', 'Dormagen', 'Bremen']);

      await press(rendered, 'City');
      expect(header(root, 'City').getAttribute('aria-sort')).toBe('ascending');
    });

    it('sorts numbers by value and timestamps by time, and only one column is sorted at a time', async () => {
      const rendered = await render();
      const { root } = rendered;

      await press(rendered, 'Inhabitants');
      expect(cities(root)).toEqual(['Dormagen', 'Dresden', 'Bremen', 'Essen', 'Köln']);

      await press(rendered, 'Updated');
      expect(cities(root)).toEqual(['Bremen', 'Essen', 'Köln', 'Dormagen', 'Dresden']);
      expect(header(root, 'Updated').getAttribute('aria-sort')).toBe('ascending');
      expect(header(root, 'Inhabitants').getAttribute('aria-sort')).toBe('none');
    });

    it('announces the sort politely, in the language', async () => {
      const rendered = await render();

      expect(status(rendered.root)).toBe('');
      await press(rendered, 'City');
      expect(status(rendered.root)).toBe('Sorted by City, ascending');

      await press(rendered, 'City');
      expect(status(rendered.root)).toBe('Sorted by City, descending');
    });

    it('does not change the rows that were passed in', async () => {
      const rendered = await render();
      const before = ROWS.map(row => row['city']);

      await press(rendered, 'City');

      expect(ROWS.map(row => row['city'])).toEqual(before);
    });

    it('keeps the active local sort when the language changes and sorts with the rules of the new language', async () => {
      const rows: readonly TableRow[] = Object.freeze([
        Object.freeze({ city: 'Lyon' }),
        Object.freeze({ city: 'Łeba' }),
        Object.freeze({ city: 'Lima' }),
      ]);
      const rendered = await render();
      const { host, root, update } = rendered;

      host.rows.set(rows);
      await update();
      await press(rendered, 'City');
      expect(header(root, 'City').getAttribute('aria-sort')).toBe('ascending');
      expect(cities(root)).toEqual(['Łeba', 'Lima', 'Lyon']);

      await useLanguage('pl');
      await update();
      expect(cities(root)).toEqual(['Lima', 'Lyon', 'Łeba']);
      expect(header(root, 'City').getAttribute('aria-sort')).toBe('ascending');

      await press(rendered, 'City');
      expect(cities(root)).toEqual(['Łeba', 'Lyon', 'Lima']);

      await useLanguage('en');
      await update();
      expect(cities(root)).toEqual(['Lyon', 'Lima', 'Łeba']);
      expect(header(root, 'City').getAttribute('aria-sort')).toBe('descending');

      expect(rows.map(row => row['city'])).toEqual(['Lyon', 'Łeba', 'Lima']);
    });

    it('keeps the active local sort when the parent replaces the rows and sorts the new rows', async () => {
      const first: readonly TableRow[] = Object.freeze([
        Object.freeze({ city: 'Zulu' }),
        Object.freeze({ city: 'Alpha' }),
        Object.freeze({ city: 'Bravo' }),
      ]);
      const second: readonly TableRow[] = Object.freeze([
        Object.freeze({ city: 'Zulu' }),
        Object.freeze({ city: 'Delta' }),
        Object.freeze({ city: 'Beta' }),
      ]);
      const third: readonly TableRow[] = Object.freeze([
        Object.freeze({ city: 'Alpha' }),
        Object.freeze({ city: 'Charlie' }),
        Object.freeze({ city: 'Beta' }),
      ]);
      const rendered = await render();
      const { host, root, update } = rendered;

      host.rows.set(first);
      await update();
      await press(rendered, 'City');
      expect(cities(root)).toEqual(['Alpha', 'Bravo', 'Zulu']);

      host.rows.set(second);
      await update();
      expect(cities(root)).toEqual(['Beta', 'Delta', 'Zulu']);
      expect(header(root, 'City').getAttribute('aria-sort')).toBe('ascending');

      await press(rendered, 'City');
      expect(cities(root)).toEqual(['Zulu', 'Delta', 'Beta']);

      host.rows.set(third);
      await update();
      expect(cities(root)).toEqual(['Charlie', 'Beta', 'Alpha']);
      expect(header(root, 'City').getAttribute('aria-sort')).toBe('descending');

      expect(first.map(row => row['city'])).toEqual(['Zulu', 'Alpha', 'Bravo']);
      expect(second.map(row => row['city'])).toEqual(['Zulu', 'Delta', 'Beta']);
      expect(third.map(row => row['city'])).toEqual(['Alpha', 'Charlie', 'Beta']);
    });
  });

  describe('controlled sorting', () => {
    it('reports repeated header sort requests and keeps the supplied order until the parent accepts', async () => {
      const rendered = await render();
      const { fixture, host, root } = rendered;
      host.serverSort.set({ key: 'city', direction: 'ascending' });
      await rendered.update();
      const table = fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
      const requests = jest.fn();
      table.sortChange.subscribe(requests);

      await press(rendered, 'City');
      expect(cities(root)).toEqual(['Köln', 'Dormagen', 'Essen', 'Dresden', 'Bremen']);
      await press(rendered, 'City');

      expect(requests.mock.calls).toEqual([
        [{ key: 'city', direction: 'descending' }],
        [{ key: 'city', direction: 'descending' }],
      ]);
      expect(host.serverSort()).toEqual({ key: 'city', direction: 'ascending' });
      expect(header(root, 'City').getAttribute('aria-sort')).toBe('ascending');
      expect(cities(root)).toEqual(['Köln', 'Dormagen', 'Essen', 'Dresden', 'Bremen']);

      host.serverSort.set({ key: 'city', direction: 'descending' });
      await rendered.update();
      expect(header(root, 'City').getAttribute('aria-sort')).toBe('descending');
      expect(cities(root)).toEqual(['Köln', 'Dormagen', 'Essen', 'Dresden', 'Bremen']);
      await press(rendered, 'City');

      expect(requests.mock.calls).toEqual([
        [{ key: 'city', direction: 'descending' }],
        [{ key: 'city', direction: 'descending' }],
        [{ key: 'city', direction: 'ascending' }],
      ]);
      expect(cities(root)).toEqual(['Köln', 'Dormagen', 'Essen', 'Dresden', 'Bremen']);

      await press(rendered, 'Inhabitants');

      expect(requests.mock.calls).toEqual([
        [{ key: 'city', direction: 'descending' }],
        [{ key: 'city', direction: 'descending' }],
        [{ key: 'city', direction: 'ascending' }],
        [{ key: 'population', direction: 'ascending' }],
      ]);
      expect(cities(root)).toEqual(['Köln', 'Dormagen', 'Essen', 'Dresden', 'Bremen']);
    });
  });

  describe('filter', () => {
    const type = async (rendered: Rendered, text: string): Promise<void> => {
      const field = find<HTMLInputElement>(rendered.root, 'input[type="search"]');

      field.value = text;
      field.dispatchEvent(new Event('input'));
      await rendered.update();
    };

    it('has no filter unless asked for', async () => {
      const { root } = await render();

      expect(root.querySelector('input[type="search"]')).toBeNull();
    });

    it('names the filter after the table and keeps the rows that contain the text in any column', async () => {
      const rendered = await render();

      rendered.host.filterable.set(true);
      await rendered.update();
      expect(
        find<HTMLInputElement>(rendered.root, 'input[type="search"]').labels?.[0]?.textContent,
      ).toBe('Filter Large cities');

      await type(rendered, 'BR');
      expect(cities(rendered.root)).toEqual(['Bremen']);

      await type(rendered, '560.000');
      expect(cities(rendered.root)).toEqual([]);

      await type(rendered, '560,000');
      expect(cities(rendered.root)).toEqual(['Dresden']);
    });

    it('announces how many rows are left and says so in the table when none are', async () => {
      const rendered = await render();

      rendered.host.filterable.set(true);
      await rendered.update();
      await type(rendered, 'e');
      expect(status(rendered.root)).toBe('4 of 5 rows shown');

      await type(rendered, 'zzz');
      expect(status(rendered.root)).toBe('0 of 5 rows shown');
      expect(find(rendered.root, 'tbody td').textContent).toBe('No rows to show.');
    });

    it('filters before it sorts, and sorts what is left', async () => {
      const rendered = await render();

      rendered.host.filterable.set(true);
      await rendered.update();
      await press(rendered, 'City');
      await type(rendered, 'e');

      expect(cities(rendered.root)).toEqual(['Bremen', 'Dormagen', 'Dresden', 'Essen']);
    });

    it('reapplies the active query when the number and date language changes', async () => {
      const rendered = await render();

      rendered.host.filterable.set(true);
      await rendered.update();

      await type(rendered, '560.000');
      expect(cities(rendered.root)).toEqual([]);

      await useLanguage('de');
      await rendered.update();
      expect(cities(rendered.root)).toEqual(['Dresden']);

      await useLanguage('en');
      await rendered.update();
      expect(cities(rendered.root)).toEqual([]);

      await type(rendered, '560,000');
      expect(cities(rendered.root)).toEqual(['Dresden']);

      await type(rendered, '25/10/2026, 15:04');
      expect(cities(rendered.root)).toEqual(['Dresden']);

      await useLanguage('de');
      await rendered.update();
      expect(cities(rendered.root)).toEqual([]);

      await type(rendered, '25.10.2026, 15:04');
      expect(cities(rendered.root)).toEqual(['Dresden']);
    });

    it('reapplies the active query only to supplied columns without changing the rows', async () => {
      const rows: readonly TableRow[] = Object.freeze([
        Object.freeze({ city: 'Alpha', note: 'needle', unlisted: 'outside' }),
        Object.freeze({ city: 'Beta', note: 'other', unlisted: 'needle' }),
      ]);
      const both: readonly TableColumn[] = [
        { key: 'city', label: 'City' },
        { key: 'note', label: 'Note' },
      ];
      const cityOnly: readonly TableColumn[] = [{ key: 'city', label: 'City' }];
      const rendered = await render();
      const changeDetector = rendered.fixture.debugElement.injector.get(ChangeDetectorRef);

      rendered.host.rows.set(rows);
      rendered.host.columns = both;
      rendered.host.filterable.set(true);
      await rendered.update();

      await type(rendered, 'needle');
      expect(cities(rendered.root)).toEqual(['Alpha']);

      rendered.host.columns = cityOnly;
      changeDetector.markForCheck();
      await rendered.update();
      expect(cities(rendered.root)).toEqual([]);

      rendered.host.columns = both;
      changeDetector.markForCheck();
      await rendered.update();
      expect(cities(rendered.root)).toEqual(['Alpha']);

      expect(rows).toEqual([
        { city: 'Alpha', note: 'needle', unlisted: 'outside' },
        { city: 'Beta', note: 'other', unlisted: 'needle' },
      ]);
    });
  });

  describe('pages', () => {
    const next = (root: HTMLElement): HTMLButtonElement =>
      find<HTMLButtonElement>(root, 'nav button:last-of-type');
    const previous = (root: HTMLElement): HTMLButtonElement =>
      find<HTMLButtonElement>(root, 'nav button:first-of-type');

    it('shows all rows and no paging without a page size, and no paging for one page', async () => {
      const { host, root, update } = await render();

      expect(root.querySelector('nav')).toBeNull();
      host.pageSize.set(10);
      await update();
      expect(root.querySelector('nav')).toBeNull();
      expect(cities(root)).toHaveLength(5);
    });

    it('shows one page of rows with a named navigation of two real buttons and the position', async () => {
      const { host, root, update } = await render();

      host.pageSize.set(2);
      await update();
      const nav = find(root, 'nav');

      expect(nav.getAttribute('aria-label')).toBe('Pages of Large cities');
      expect(cities(root)).toEqual(['Köln', 'Dormagen']);
      expect(nav.querySelectorAll('button')).toHaveLength(2);
      expect(
        Array.from(nav.querySelectorAll('button')).every(button => button.type === 'button'),
      ).toBe(true);
      expect(find(nav, '.position').textContent).toBe('Page 1 of 3');
    });

    it('moves with the buttons, announces the page and keeps the focus where it is', async () => {
      const rendered = await render();

      rendered.host.pageSize.set(2);
      await rendered.update();
      next(rendered.root).focus();
      next(rendered.root).click();
      await rendered.update();

      expect(cities(rendered.root)).toEqual(['Essen', 'Dresden']);
      expect(find(rendered.root, '.position').textContent).toBe('Page 2 of 3');
      expect(status(rendered.root)).toBe('Page 2 of 3');

      next(rendered.root).click();
      await rendered.update();
      expect(cities(rendered.root)).toEqual(['Bremen']);
      // at the end the button is aria-disabled, not disabled, so it stays focusable and keeps the focus
      expect(next(rendered.root).getAttribute('aria-disabled')).toBe('true');
      expect(next(rendered.root).disabled).toBe(false);
      expect(document.activeElement).toBe(next(rendered.root));

      previous(rendered.root).click();
      await rendered.update();
      expect(cities(rendered.root)).toEqual(['Essen', 'Dresden']);
    });

    it('ignores a press on the button at the end of the range', async () => {
      const rendered = await render();

      rendered.host.pageSize.set(2);
      await rendered.update();
      expect(previous(rendered.root).getAttribute('aria-disabled')).toBe('true');
      previous(rendered.root).click();
      await rendered.update();

      expect(cities(rendered.root)).toEqual(['Köln', 'Dormagen']);
      expect(find(rendered.root, '.position').textContent).toBe('Page 1 of 3');

      next(rendered.root).click();
      next(rendered.root).click();
      next(rendered.root).click();
      await rendered.update();
      expect(find(rendered.root, '.position').textContent).toBe('Page 3 of 3');
    });

    it('returns to the first page when the sort or the filter changes the rows', async () => {
      const rendered = await render();

      rendered.host.pageSize.set(2);
      rendered.host.filterable.set(true);
      await rendered.update();
      next(rendered.root).click();
      await rendered.update();
      expect(find(rendered.root, '.position').textContent).toBe('Page 2 of 3');

      await press(rendered, 'City');
      expect(find(rendered.root, '.position').textContent).toBe('Page 1 of 3');
      expect(cities(rendered.root)).toEqual(['Bremen', 'Dormagen']);

      next(rendered.root).click();
      await rendered.update();
      const field = find<HTMLInputElement>(rendered.root, 'input[type="search"]');

      field.value = 'e';
      field.dispatchEvent(new Event('input'));
      await rendered.update();
      expect(find(rendered.root, '.position').textContent).toBe('Page 1 of 2');
    });

    it('never shows a page after the last one when the rows shrink', async () => {
      const rendered = await render();

      rendered.host.pageSize.set(2);
      await rendered.update();
      next(rendered.root).click();
      next(rendered.root).click();
      await rendered.update();
      expect(cities(rendered.root)).toEqual(['Bremen']);

      rendered.host.rows.set(ROWS.slice(0, 3));
      await rendered.update();
      expect(find(rendered.root, '.position').textContent).toBe('Page 2 of 2');
      expect(cities(rendered.root)).toEqual(['Essen']);
    });
  });

  describe('cards', () => {
    it('renders no card list unless asked to', async () => {
      const rendered = await render();

      expect(rendered.root.querySelector('.cards')).toBeNull();
      expect(find(rendered.root, '.scroll').hasAttribute('data-cards')).toBe(false);
    });

    it('shows each visible row as a labelled card with the first column as its title and link', async () => {
      const rendered = await render();

      rendered.host.cards.set(true);
      rendered.host.link.set('note');
      rendered.host.pageSize.set(2);
      await rendered.update();
      const cards = Array.from(rendered.root.querySelectorAll('.cards > li'));

      expect(find(rendered.root, '.scroll').hasAttribute('data-cards')).toBe(true);
      expect(find(rendered.root, '.cards').getAttribute('aria-label')).toBe('Large cities');
      expect(cards).toHaveLength(2);
      expect(cards[0]?.querySelector('.card-title')?.textContent?.trim()).toBe('Köln');
      expect(cards[0]?.querySelector('.card-title a')?.getAttribute('href')).toBe('/a');
      expect(Array.from(cards[0]?.querySelectorAll('dt') ?? []).map(dt => dt.textContent)).toEqual([
        'Inhabitants',
        'Updated',
        'Note',
      ]);
      expect(cards[0]?.querySelector('time')?.getAttribute('datetime')).toBe(
        '2026-10-19T21:05:00Z',
      );
    });

    it('says so when no row is left', async () => {
      const rendered = await render();

      rendered.host.cards.set(true);
      rendered.host.rows.set([]);
      await rendered.update();

      expect(find(rendered.root, '.cards li').textContent).toContain('No rows to show');
    });
  });
});

describe('Table worklist cells', () => {
  it('preserves badge labels and falls back to neutral tones in the table and cards', async () => {
    const { host, root, update } = await render();
    host.columns = [
      { key: 'title', label: 'Request' },
      { key: 'state', label: 'State', type: 'badge', toneKey: 'tone' },
    ];
    host.cards.set(true);
    host.rows.set([
      { title: 'One', state: 'Scheduled', tone: 'info' },
      { title: 'Two', state: 'Complete', tone: 'success' },
      { title: 'Three', state: 'Pending', tone: 'warning' },
      { title: 'Four', state: 'Failed', tone: 'error' },
      { title: 'Five', state: 'Inactive', tone: 'neutral' },
      { title: 'Six', state: 'Custom state', tone: 'custom' },
      { title: 'Seven', state: 'Numeric tone', tone: 19 },
      { title: 'Eight', state: 'Missing tone' },
    ]);
    await update();

    const labels = [
      'Scheduled',
      'Complete',
      'Pending',
      'Failed',
      'Inactive',
      'Custom state',
      'Numeric tone',
      'Missing tone',
    ];
    const tones = [
      'info',
      'success',
      'warning',
      'error',
      'neutral',
      'neutral',
      'neutral',
      'neutral',
    ];
    const tableBadges = Array.from(root.querySelectorAll('tbody bx-badge'));
    const cardBadges = Array.from(root.querySelectorAll('.cards bx-badge'));
    expect(tableBadges.map(badge => badge.textContent?.trim())).toEqual(labels);
    expect(tableBadges.map(badge => badge.getAttribute('data-tone'))).toEqual(tones);
    expect(cardBadges.map(badge => badge.textContent?.trim())).toEqual(labels);
    expect(cardBadges.map(badge => badge.getAttribute('data-tone'))).toEqual(tones);
  });

  it('renders badges, details and emphasis in the table and compact cards, omitting an empty badge', async () => {
    const { host, root, update } = await render();
    host.columns = [
      { key: 'title', label: 'Request', detailKey: 'snippet', mutedKey: 'muted' },
      { key: 'state', label: 'State', type: 'badge', toneKey: 'tone', detailKey: 'reason' },
    ];
    host.cards.set(true);
    host.link.set('href');
    host.rows.set([
      {
        title: '<script>Title</script>',
        snippet: 'First line',
        state: 'Reply not sent',
        tone: 'error',
        reason: 'Try again',
        emphasis: 1,
        href: '/one',
      },
      { title: 'Other', state: '', tone: 'success', emphasis: 0, muted: 1 },
    ]);
    await update();
    expect(root.querySelectorAll('bx-badge')).toHaveLength(2);
    expect(
      Array.from(root.querySelectorAll('bx-badge')).map(badge => badge.getAttribute('data-tone')),
    ).toEqual(['error', 'error']);
    expect(root.querySelectorAll('th.emphasized, .card-title.emphasized')).toHaveLength(2);
    expect(Array.from(root.querySelectorAll('.muted')).map(cell => cell.textContent)).toEqual([
      'Other',
      'Other',
    ]);
    expect(root.querySelectorAll('.fact[data-type="badge"]')).toHaveLength(2);
    expect(
      Array.from(root.querySelectorAll('.cell-detail')).map(detail => detail.textContent?.trim()),
    ).toEqual(['First line', 'Try again', 'First line']);
    expect(find(root, 'tbody th a').textContent).toContain('<script>Title</script>');
    expect(root.querySelector('script')).toBeNull();
    expect(find(root, '.cards .row-link').getAttribute('href')).toBe('/one');
  });

  it('leaves out the label of a card fact when cardLabel returns an empty text', async () => {
    const { host, root, update } = await render();
    host.columns = [
      { key: 'title', label: 'Request' },
      { key: 'owner', label: 'Owner', cardLabel: row => (row['owner'] ? 'Owner' : '') },
    ];
    host.cards.set(true);
    host.rows.set([
      { title: 'One', owner: 'Alex' },
      { title: 'Two', owner: '' },
    ]);
    await update();
    expect(
      Array.from(root.querySelectorAll('.cards li')).map(li => li.querySelectorAll('dt').length),
    ).toEqual([1, 0]);
  });
});

describe('Table stripe variant', () => {
  it.each(['light', 'dark'])('opts into table and card striping in %s mode', async scheme => {
    const { host, root, update } = await render();
    root.setAttribute('data-scheme', scheme);
    host.cards.set(true);
    await update();
    expect(root.querySelector('table')?.hasAttribute('data-striped')).toBe(false);
    expect(root.querySelector('.cards')?.hasAttribute('data-striped')).toBe(false);
    host.striped.set(true);
    await update();
    expect(root.querySelector('table')?.hasAttribute('data-striped')).toBe(true);
    expect(root.querySelector('.cards')?.hasAttribute('data-striped')).toBe(true);
    expect(cities(root)).toEqual(ROWS.map(row => row['city']));
    expect(
      Array.from(root.querySelectorAll('.cards .card-title')).map(title =>
        title.textContent?.trim(),
      ),
    ).toEqual(ROWS.map(row => row['city']));
    host.striped.set(false);
    await update();
    expect(root.querySelectorAll('[data-striped]')).toHaveLength(0);
  });
});
