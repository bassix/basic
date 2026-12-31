/** A fully visible last section counts from this share of its height on (subpixel rounding never reaches 1). */
const FULL = 0.95;

/** What `spySections` returns: `pin` marks a section the visitor jumped to, `stop` ends the observation. */
export interface SectionSpy {
  pin(id: string): void;
  stop(): void;
}

/** Reaches above the start of any page: what lies there has passed. */
const ABOVE = 1_000_000;

/**
 * Scroll spy of a long page: reports the id of the section that is current while the page scrolls. It works with two
 * `IntersectionObserver`s and no scroll listener. One watches everything above a line just below the sticky bars (the
 * top quarter of the space under them): the last section in page order that began above the line is the current one,
 * also after a jump that never showed it. The other watches the visible area: when the last section is fully visible
 * the page cannot scroll further, so the section the visitor jumped to (`pin`, or the fragment of the URL) wins when
 * it is visible below the line, and otherwise the last section is current. Without this, a short section at the end of
 * the page would never be marked. A page that shows all its sections at once keeps the first one. The line follows the
 * viewport, so a resize starts the observation again. The order of the sections is the order in the document, whatever
 * order the caller lists them in.
 */
export function spySections(
  win: Window & typeof globalThis,
  targets: readonly HTMLElement[],
  onCurrent: (id: string) => void,
): SectionSpy {
  const elements = [...targets].sort((a, b) =>
    a.compareDocumentPosition(b) & win.Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );
  // a browser without the observer (none today) keeps the list without a marker; a jump still marks its section
  const supported = typeof win.IntersectionObserver === 'function';
  const passed = new Set<Element>();
  const visible = new Set<Element>();
  const last = elements.at(-1);
  let lastFull = false;
  let pinned = win.location.hash.slice(1);
  let observers: IntersectionObserver[] = [];
  let line = 0;

  const update = (): void => {
    // above the first section (the top of the page) the first one is current
    let next = elements.reduce((last, element, index) => (passed.has(element) ? index : last), 0);

    if (lastFull) {
      const above = (elements[0]?.getBoundingClientRect().top ?? 0) > line;
      const target = elements.findIndex(element => element.id === pinned);
      const jumped = elements[target];

      next =
        jumped !== undefined && target > next && visible.has(jumped)
          ? target
          : above
            ? next
            : elements.length - 1;
    }

    onCurrent(elements[next]?.id ?? '');
  };

  const watch = (
    margin: string,
    threshold: number[],
    handle: (entry: IntersectionObserverEntry) => void,
  ): IntersectionObserver => {
    const observer = new win.IntersectionObserver(
      entries => {
        entries.forEach(handle);
        update();
      },
      { rootMargin: margin, threshold },
    );

    elements.forEach(element => observer.observe(element));

    return observer;
  };

  const start = (): void => {
    const first = elements[0];

    if (first === undefined) {
      return;
    }

    // the scroll margin of a section is the height of the sticky bars above it: the header, below `lg` the Contents bar
    line = Number.parseFloat(win.getComputedStyle(first).scrollMarginTop) || 0;
    const band = Math.max(1, Math.round((win.innerHeight - line) / 4));
    const rest = Math.max(0, win.innerHeight - line - band);
    // the content below the last section (the page footer): the visible area ends above it, so the last section is
    // fully visible only when the page cannot scroll further, also in a window taller than the end of the page (4K)
    const end = last?.getBoundingClientRect().bottom ?? 0;
    const tail = Math.round(win.document.documentElement.scrollHeight - (end + win.scrollY));

    passed.clear();
    visible.clear();
    lastFull = false;
    observers = [
      watch(`${ABOVE}px 0px -${rest}px 0px`, [0], entry => {
        passed[entry.isIntersecting ? 'add' : 'delete'](entry.target);
      }),
      watch(`-${line}px 0px ${tail > 0 ? -tail : 0}px 0px`, [0, FULL], entry => {
        visible[entry.isIntersecting ? 'add' : 'delete'](entry.target);

        if (entry.target === last) {
          lastFull = entry.isIntersecting && entry.intersectionRatio >= FULL;
        }
      }),
    ];
  };

  const restart = (): void => {
    observers.forEach(observer => observer.disconnect());
    start();
  };

  if (supported) {
    start();
    win.addEventListener('resize', restart, { passive: true });
  }

  return {
    pin: id => {
      pinned = id;
      onCurrent(id);
    },
    stop: () => {
      win.removeEventListener('resize', restart);
      observers.forEach(observer => observer.disconnect());
    },
  };
}

const SCROLL_PADDING = 8;

/** Scrolls a list so that an entry is visible, and nothing else: `scrollIntoView` would move the page as well. */
export function keepInView(list: HTMLElement, entry: Element | null): void {
  if (entry === null) return;
  const box = list.getBoundingClientRect();
  const at = entry.getBoundingClientRect();

  if (at.top < box.top) list.scrollTop += at.top - box.top - SCROLL_PADDING;
  else if (at.bottom > box.bottom) list.scrollTop += at.bottom - box.bottom + SCROLL_PADDING;
  if (at.left < box.left) list.scrollLeft += at.left - box.left - SCROLL_PADDING;
  else if (at.right > box.right) list.scrollLeft += at.right - box.right + SCROLL_PADDING;
}
