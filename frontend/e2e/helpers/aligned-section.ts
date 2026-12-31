import type { Locator } from '@playwright/test';

/**
 * Give the screenshot a whole page origin regardless of preceding content. The top is never left below the whole pixel:
 * the screenshot rounds it down, and a part that starts 1/64 px too high would bring one row of what stands above.
 *
 * A dialog and a snackbar are fixed to the window. Nothing above them on the page moves them, so they stay as they are.
 */
export async function alignedSection(section: Locator): Promise<Locator> {
  const { before, after } = await section.evaluate(element => {
    const pageTop = (): number => element.getBoundingClientRect().top + window.scrollY;
    const before = pageTop();
    // Preserve the margin box for stretched grid cells.
    const { marginTop, marginBottom, position } = getComputedStyle(element);
    if (position === 'fixed') return { before: 0, after: 0 };
    const offset = Math.ceil(before) - before;
    if (offset > 0) {
      element.style.marginTop = `${Number.parseFloat(marginTop) + offset}px`;
      element.style.marginBottom = `${Number.parseFloat(marginBottom) - offset}px`;
    }
    return { before, after: pageTop() };
  });
  if (after !== Math.ceil(before)) {
    throw new Error(
      `Cannot align screenshot section: page top was ${before}px, expected ${Math.ceil(before)}px, got ${after}px.`,
    );
  }
  return section;
}
