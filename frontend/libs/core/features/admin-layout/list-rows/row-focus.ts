import { followFocus } from '@basic/components';

import { entryOf, listRows } from './moved-rows';

/** The first thing in a row that takes the focus: its selection, the link with its name or its first button. */
const REACHABLE = 'input:enabled, a[href], button:enabled';

/** Where an entry stands: its place in the group of its neighbours, such as the children of one category. */
interface Place {
  readonly row: HTMLElement;
  readonly group: Element | null;
  readonly index: number;
}

/**
 * Remembers what has the focus in a list. An entry that leaves takes the focus with it, and a part that is out of reach
 * drops it. Then the focus goes back to what had it, or on to the next entry, the one before or the entry around it.
 */
export class RowFocus {
  private held: { readonly element: HTMLElement; places: readonly Place[] } | null = null;
  private readonly listening = new AbortController();

  constructor(
    private readonly list: HTMLElement,
    private readonly view: Window & typeof globalThis,
  ) {
    followFocus(view.document, this.listening.signal, focused => this.follow(focused));
  }

  public stop(): void {
    this.listening.abort();
  }

  /** The rows have changed. `waiting`: the answer to a new query is still to come, and `giveBack` follows it. */
  public changed(waiting: boolean): void {
    if (!this.held) return;
    const { element } = this.held;
    if (element.isConnected) this.held.places = this.placesOf(element);
    if (waiting || !this.lost()) return;
    // An entry that changes its place leaves the page for a moment and loses the focus.
    if (element.isConnected) element.focus({ preventScroll: true });
    // Without a neighbour it is for the page to say where the focus goes, for example to the number of entries.
    else if (!this.held.places[0]?.row.isConnected)
      this.next(this.held.places)?.focus({ preventScroll: true });
  }

  /** The rows of a new query are there. */
  public giveBack(): void {
    if (!this.held || !this.lost()) return;
    const { element, places } = this.held;
    const place = element.isConnected ? element : (this.next(places) ?? this.anywhere(places));
    // An empty list may have nothing to go to.
    if (!place) this.list.tabIndex = -1;
    (place ?? this.list).focus({ preventScroll: true });
  }

  private lost(): boolean {
    return this.view.document.activeElement === this.view.document.body;
  }

  private follow(target: Element | null): void {
    this.held =
      target instanceof this.view.HTMLElement && this.list.contains(target)
        ? { element: target, places: this.placesOf(target) }
        : null;
  }

  /** The entry of an element first, then the entries around it. */
  private placesOf(element: Element): readonly Place[] {
    const rows = this.rows();
    const places: Place[] = [];
    for (let row = entryOf(rows, element); row; row = entryOf(rows, row.parentElement)) {
      const group = row.parentElement;
      places.push({ row, group, index: this.within(rows, group).indexOf(row) });
    }
    return places;
  }

  private next(places: readonly Place[]): HTMLElement | null {
    const rows = this.rows();
    for (const { row, group, index } of places) {
      const place = row.isConnected
        ? reachable([row])
        : reachable(nearest(this.within(rows, group), index));
      if (place) return place;
    }
    return null;
  }

  /** The table or the list around the rows is another one now. */
  private anywhere(places: readonly Place[]): HTMLElement | null {
    const rows = this.rows();
    const outer = places.at(-1);
    const all = rows.filter(row => !entryOf(rows, row.parentElement));
    return (
      (outer && reachable(nearest(all, outer.index))) ??
      this.list.querySelector<HTMLElement>(REACHABLE)
    );
  }

  private within(rows: readonly HTMLElement[], group: Element | null): readonly HTMLElement[] {
    return rows.filter(row => row.parentElement === group);
  }

  /** The rows that are shown; a table has its cards in the page as well. */
  private rows(): readonly HTMLElement[] {
    return listRows(this.list).filter(row => row.checkVisibility?.() !== false);
  }
}

/** The rows from a place on, then those before it from the nearest. */
function nearest(rows: readonly HTMLElement[], index: number): readonly HTMLElement[] {
  return [...rows.slice(index), ...rows.slice(0, index).reverse()];
}

function reachable(rows: readonly HTMLElement[]): HTMLElement | null {
  for (const row of rows) {
    const place = row.querySelector<HTMLElement>(REACHABLE);
    if (place) return place;
  }
  return null;
}
