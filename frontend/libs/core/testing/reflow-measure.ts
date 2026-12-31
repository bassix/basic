export interface OverflowElement {
  readonly selector: string;
  readonly tag: string;
  readonly classes: string;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly text: string;
  readonly whiteSpace: string;
  readonly overflowWrap: string;
  readonly position: string;
  readonly transform: string;
  readonly visibility: string;
  readonly display: string;
  readonly right: number;
  /** Pseudo-elements have no DOM rectangle; keep computed widths, including nonnumeric values such as auto. */
  readonly beforeWidth: string;
  readonly afterWidth: string;
}

export interface ReflowMeasure {
  readonly scrollWidth: number;
  readonly innerWidth: number;
  readonly deepest: OverflowElement | null;
  readonly widestChild: OverflowElement | null;
  /** Unfiltered candidates, including locally clipped, hidden, positioned and transformed elements. */
  readonly overflowing: readonly OverflowElement[];
}

/** Runs directly in locator.evaluate: keep this independent of module-scoped helpers. */
export function measureReflow(root: Element): ReflowMeasure {
  const view = root.ownerDocument.defaultView;
  if (!view) throw new Error('The reflow document has no browser window.');
  const innerWidth = view.innerWidth;
  let deepest: Element | undefined;
  let deepestDepth = -1;
  let widest: Element | undefined;
  let widestWidth = -1;
  const overflowing: { element: Element; right: number; excess: number }[] = [];
  const pseudos = new Map<Element, { beforeWidth: string; afterWidth: string }>();
  // Include the root: scrollWidth may be nonzero even when no child rectangle crosses the viewport.
  for (const element of [root, ...root.querySelectorAll('*')]) {
    const right = element.getBoundingClientRect().right;
    const beforeWidth = view.getComputedStyle(element, '::before').width;
    const afterWidth = view.getComputedStyle(element, '::after').width;
    pseudos.set(element, { beforeWidth, afterWidth });
    const excess = Math.max(
      element.scrollWidth - element.clientWidth,
      (Number.parseFloat(beforeWidth) || 0) - element.clientWidth,
      (Number.parseFloat(afterWidth) || 0) - element.clientWidth,
    );
    if (right > innerWidth || excess > 0) overflowing.push({ element, right, excess });
  }
  for (const element of root.querySelectorAll('*')) {
    const box = element.getBoundingClientRect();
    const style = view.getComputedStyle(element);
    if (box.width === 0 || box.height === 0 || style.visibility === 'hidden') continue;
    // A locally scrolling table or clipped screen-reader label does not contribute its contents to page overflow.
    let clipped = false;
    let depth = 0;
    for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
      depth += 1;
      const overflow = view.getComputedStyle(ancestor).overflowX;
      const boundary = ancestor.getBoundingClientRect();
      if (
        ['auto', 'scroll', 'hidden', 'clip'].includes(overflow) &&
        boundary.left >= 0 &&
        boundary.right <= innerWidth
      ) {
        clipped = true;
        break;
      }
    }
    if (clipped) continue;
    // Width is box geometry, not scrollWidth inherited from an overflowing descendant.
    if (box.width >= widestWidth) {
      widest = element;
      widestWidth = box.width;
    }
    if ((box.right > innerWidth || box.left < 0) && depth >= deepestDepth) {
      deepest = element;
      deepestDepth = depth;
    }
  }
  const describe = (target: Element | undefined): OverflowElement | null => {
    if (!target) return null;
    const path: string[] = [];
    for (let element: Element | null = target; element; element = element.parentElement) {
      const tag = element.tagName.toLowerCase();
      const siblings = Array.from(element.parentElement?.children ?? [element]).filter(
        sibling => sibling.tagName.toLowerCase() === tag,
      );
      path.unshift(`${tag}:nth-of-type(${siblings.indexOf(element) + 1})`);
    }
    const style = view.getComputedStyle(target);
    return {
      selector: path.join(' > '),
      tag: target.tagName.toLowerCase(),
      classes: target.getAttribute('class') ?? '',
      scrollWidth: target.scrollWidth,
      clientWidth: target.clientWidth,
      text: (target.textContent ?? '').trim().slice(0, 80),
      whiteSpace: style.whiteSpace,
      overflowWrap: style.overflowWrap,
      position: style.position,
      transform: style.transform,
      visibility: style.visibility,
      display: style.display,
      right: target.getBoundingClientRect().right,
      beforeWidth: pseudos.get(target)?.beforeWidth ?? '',
      afterWidth: pseudos.get(target)?.afterWidth ?? '',
    };
  };
  return {
    scrollWidth: root.scrollWidth,
    innerWidth,
    deepest: describe(deepest),
    widestChild: describe(widest),
    overflowing: overflowing
      .sort((a, b) => b.right - a.right || b.excess - a.excess)
      .slice(0, 5)
      .flatMap(({ element }) => {
        const description = describe(element);
        return description ? [{ ...description, text: description.text.slice(0, 60) }] : [];
      }),
  };
}
