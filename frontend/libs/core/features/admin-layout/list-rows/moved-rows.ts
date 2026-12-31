/**
 * Milliseconds after a row has moved in which a click on it does nothing. A person needs about a quarter of a second to
 * see a change and to act on it. A click that comes sooner was meant for what stood there before. The rest is the time
 * until the browser shows the change.
 */
export const SETTLE_MS = 300;

/**
 * The rows of a list in the order of the page: of a table, its cards or a plain list, without the page numbers. A list
 * inside a row holds facts of that row. If it holds entries with actions of their own, each of them says `data-entry`.
 */
export function listRows(list: Element): readonly HTMLElement[] {
  return Array.from(list.querySelectorAll<HTMLElement>('tbody > tr, li')).filter(row => {
    const outer = row.parentElement?.closest('tr, li, nav');
    return row.hasAttribute('data-entry') || !outer || !list.contains(outer);
  });
}

/** The entry that holds this part of the list. Of entries inside each other it is the innermost one. */
export function entryOf(rows: readonly HTMLElement[], part: Node | null): HTMLElement | undefined {
  return part ? rows.filter(row => row.contains(part)).at(-1) : undefined;
}

interface Spot {
  readonly left: number;
  readonly top: number;
}

/**
 * Holds back a click on a row, on a button in it or on its open menu while the row has only just moved, because an
 * entry before it has come or gone. The keyboard is not affected: its focus goes with the entry. `data-settling` on the
 * list tells a browser test, which clicks faster than a person, to wait.
 */
export class MovedRows {
  private spots = new Map<HTMLElement, Spot>();
  private readonly moved = new WeakMap<Element, number>();
  private readonly changes: MutationObserver;
  private settling = 0;

  constructor(
    private readonly list: HTMLElement,
    private readonly view: Window & typeof globalThis,
    private readonly changed: () => void,
  ) {
    this.changes = new view.MutationObserver(() => {
      this.compare();
      this.changed();
    });
    this.changes.observe(list, { childList: true, subtree: true });
    list.addEventListener('click', this.hold, { capture: true });
    list.addEventListener('scroll', this.scrolled, { capture: true, passive: true });
    this.compare();
  }

  public stop(): void {
    this.changes.disconnect();
    this.view.clearTimeout(this.settling);
    this.list.removeEventListener('click', this.hold, { capture: true });
    this.list.removeEventListener('scroll', this.scrolled, { capture: true });
  }

  /** Where the rows stand in the list. Scrolling the page moves the list with them. */
  private measure(): Map<HTMLElement, Spot> {
    const start = this.list.getBoundingClientRect();
    return new Map(
      listRows(this.list).map(row => {
        const { left, top } = row.getBoundingClientRect();
        return [row, { left: left - start.left, top: top - start.top }] as const;
      }),
    );
  }

  /** The person has scrolled a part of the list, such as a wide table to the side. No row has moved by that. */
  private readonly scrolled = (): void => {
    this.spots = this.measure();
  };

  private compare(): void {
    const now = this.view.performance.now();
    const spots = this.measure();
    const moved = [...spots].filter(([row, { left, top }]) => {
      const before = this.spots.get(row);
      return !before || Math.abs(before.left - left) > 1 || Math.abs(before.top - top) > 1;
    });
    // The first rows of a list take nobody's place.
    if (this.spots.size > 0 && moved.length > 0) {
      for (const [row] of moved) this.moved.set(row, now);
      this.list.setAttribute('data-settling', '');
      this.view.clearTimeout(this.settling);
      this.settling = this.view.setTimeout(
        () => this.list.removeAttribute('data-settling'),
        SETTLE_MS,
      );
    }
    this.spots = spots;
  }

  private readonly hold = (event: MouseEvent): void => {
    // Enter, Space and assistive technology click without a pointer.
    if (event.detail === 0 || !(event.target instanceof this.view.Element)) return;
    const row = entryOf([...this.spots.keys()], event.target);
    const since = row && this.moved.get(row);
    if (since === undefined || event.timeStamp - since >= SETTLE_MS) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
}
