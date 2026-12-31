/**
 * jsdom 26 has the `<dialog>` element but neither `showModal()` nor `close()`. The specs of the dialog and drawer call
 * this once, in `beforeAll`, to get the part of the browser behavior that can be written down without a layout
 * engine: `showModal()` sets the `open` attribute and `close()` removes it and fires the `close` event (a dialog
 * fires it after Escape, too). It deliberately does NOT move focus, trap Tab or react to Escape: the component's own
 * focus code is what the Jest specs test, and the browser behavior (trap, Escape, restoring focus) is proven in
 * Playwright (`e2e/public/styleguide-navigation.spec.ts`).
 */
export function polyfillDialog(): void {
  const proto = HTMLDialogElement.prototype;

  proto.showModal = function showModal(this: HTMLDialogElement): void {
    this.setAttribute('open', '');
  };
  proto.close = function close(this: HTMLDialogElement): void {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}
