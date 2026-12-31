import { DOCUMENT } from '@angular/common';
import { DestroyRef, inject, untracked } from '@angular/core';

/** `AltGraph` is the right Alt key of many European keyboards. */
const MODIFIERS = ['Alt', 'AltGraph', 'Control', 'Meta', 'Shift'];

/**
 * For a focus that waits until a change and then the list have been answered. The person may go on in the meantime,
 * for example open the menu of a row, and a late focus would close it. `view` tells what the list shows, such as its
 * tab, its search and its page.
 */
export class PersonWatch {
  private readonly document = inject(DOCUMENT);
  private readonly destroy = inject(DestroyRef);
  private listening = new AbortController();
  private acted = false;
  private scrolled = false;
  private before: unknown;

  /** `scrolls`: the page also scrolls back to a place, so the wheel counts for `still`. */
  constructor(
    private readonly view: () => unknown = () => undefined,
    private readonly scrolls = false,
  ) {
    this.destroy.onDestroy(() => this.listening.abort());
  }

  /** What the person does from now on counts. Call it before the request, or when its dialog closes. */
  public start(): void {
    this.before = untracked(this.view);
    this.forget();
  }

  /** What the person did in a dialog that stayed open until the answer does not count. Another view still does. */
  public forget(): void {
    this.listening.abort();
    if (this.destroy.destroyed) return;
    this.listening = new AbortController();
    this.acted = false;
    this.scrolled = false;
    const act = (event: Event): void => {
      if (event instanceof KeyboardEvent && MODIFIERS.includes(event.key)) return;
      this.acted = true;
      this.listening.abort();
    };
    // Assistive technology can click without a pointer or a key.
    for (const type of ['click', 'keydown', 'pointerdown'])
      this.document.addEventListener(type, act, { capture: true, signal: this.listening.signal });
    if (this.scrolls)
      this.document.addEventListener('wheel', () => (this.scrolled = true), {
        capture: true,
        passive: true,
        signal: this.listening.signal,
      });
  }

  /**
   * The page itself changes the view, such as to the page before when the last entry of a page has gone. That does not
   * count, unless the person has gone on before.
   */
  public async own(change: () => unknown): Promise<void> {
    const gone = this.goneOn();
    const changed = change();
    if (gone) return;
    this.before = untracked(this.view);
    // A navigation changes the view later, and not at all when the person has navigated in the meantime.
    if ((await changed) === true) this.before = untracked(this.view);
  }

  /** Whether the page may scroll back to a place: only for a person who has done nothing at all, not even scrolled. */
  public still(): boolean {
    return !this.acted && !this.scrolled && untracked(this.view) === this.before;
  }

  /**
   * Whether to give the focus up. Another view is enough: the Back button of the browser is neither a click nor a key.
   * In the same view the person has acted and has the focus somewhere. A focus that got lost with its row is nowhere.
   */
  public goneOn(): boolean {
    const active = this.document.activeElement;
    const lost =
      active === null || active === this.document.body || active.checkVisibility?.() === false;
    return untracked(this.view) !== this.before || (this.acted && !lost);
  }
}
