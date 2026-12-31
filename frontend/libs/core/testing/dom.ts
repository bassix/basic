/** Finds the one element a spec needs and fails with a readable message when it is missing (no `!`, no cast). */
export function find<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);

  if (element === null) {
    throw new Error(`no element matches "${selector}"`);
  }

  return element;
}

/** A picker form must handle its own submit without passing it to the editor. */
export function expectLocalSubmit(picker: Element): void {
  const escaped = jest.fn();
  const parent = picker.parentElement;
  if (!parent) throw new Error('Missing picker parent');
  parent.addEventListener('submit', escaped, { once: true });
  find(picker, 'bx-dialog').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  parent.removeEventListener('submit', escaped);
  expect(escaped).not.toHaveBeenCalled();
}

/** Clicks on an empty spot of the page. A browser takes the focus away from its control then, and jsdom does not. */
export function clickBeside({ ownerDocument: { activeElement, body } }: Element): void {
  (activeElement as HTMLElement | null)?.blur();
  body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

/** A person goes on to another control with the keyboard. jsdom does not move the focus with the key. */
export function tabTo(element: HTMLElement): void {
  const { activeElement, body } = element.ownerDocument;
  (activeElement ?? body).dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }),
  );
  element.focus();
}

/** Waits one animation frame, for what a component fills in after its first render (`bx-alert` live regions). */
export function frame(): Promise<void> {
  return new Promise(resolve => requestAnimationFrame(() => resolve()));
}

/**
 * The last step of a spec that settles a page after an action: it renders and gives every `bx-alert` that appears in
 * this render its text. A polite alert first shows its empty live region and fills it one frame after that render
 * (`components/alert/alert.ts`). A spec that waits one frame and renders once more therefore reads an empty string
 * whenever its frame came before the render of the alert, which is what a busy machine does (issue 2318). This waits
 * for the text itself.
 */
export async function settleAlerts(fixture: {
  detectChanges(): void;
  readonly nativeElement: ParentNode;
}): Promise<void> {
  fixture.detectChanges();

  // The text comes with the next frame; more than a few mean that it never comes.
  for (let frames = 0; fixture.nativeElement.querySelector('bx-alert > .alert:empty'); frames++) {
    if (frames === 10) {
      throw new Error('a bx-alert kept its empty live region for ten frames');
    }

    await frame();
    fixture.detectChanges();
  }
}

/** The texts of an element with one space between them, as a person reads neighbouring elements. */
export function plainText(element: Element | null | undefined): string {
  const words: string[] = [];

  if (element) {
    const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);

    while (walker.nextNode()) words.push(walker.currentNode.textContent ?? '');
  }

  return words.join(' ').replace(/\s+/g, ' ').trim();
}

/** What the chips above an admin list say is set, and what its button counts on a phone (`bx-list-filters`). */
export function activeFilters(root: ParentNode): { chips: string[]; button: string } {
  return {
    chips: Array.from(root.querySelectorAll('bx-active-filters bx-chip'), plainText),
    button: plainText(root.querySelector('bx-list-filters .opener')),
  };
}

/** Presses the cross of one chip of `bx-active-filters`. */
export function removeFilter(root: ParentNode, label: string): void {
  find<HTMLButtonElement>(root, `bx-active-filters button[aria-label="Remove ${label}"]`).click();
}

/** Text and spoken names a person meets on the page: a closed dialog counts for neither. */
export function perceived(root: Element): string {
  const copy = root.cloneNode(true) as Element;
  for (const closed of copy.querySelectorAll('dialog:not([open])')) closed.remove();
  const names = [...copy.querySelectorAll('[aria-label]')].map(node =>
    node.getAttribute('aria-label'),
  );
  return [copy.textContent, ...names].join(' | ');
}

/** Whether each field a person can use is locked, in page order; the hidden fields and the honeypot are none. */
export function fieldLocks(root: ParentNode): boolean[] {
  return Array.from(
    root.querySelectorAll('input:not([type="hidden"], [name="site_ref"]), select, textarea'),
  ).map(field => field.matches(':disabled'));
}
