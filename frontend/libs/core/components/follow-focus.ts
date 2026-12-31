/**
 * Tells what has the focus, now and after every change, until `signal` ends it. When a part of the page goes, the
 * browser drops its focus without a word, so whoever wants to pass it on has to know it before. A click beside
 * everything counts as a change as well: the person has gone on.
 */
export function followFocus(
  document: Document,
  signal: AbortSignal,
  tell: (focused: Element | null) => void,
): void {
  const now = (): void => tell(document.activeElement);
  const options = { capture: true, signal };
  document.addEventListener('focusin', now, options);
  // The browser takes the focus away only after this event.
  document.addEventListener('pointerdown', () => setTimeout(now), options);
  now();
}
