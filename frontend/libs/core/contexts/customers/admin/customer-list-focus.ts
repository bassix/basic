/** Run after fresh rows render; removed rows hand focus to their successor or the list heading. */
export function focusCustomerList(host: HTMLElement, id: string | null): void {
  const links =
    id === null
      ? []
      : [...host.querySelectorAll<HTMLElement>(`bx-table a[href*="/customers/${id}"]`)];
  const row = links.find(link => link.getClientRects().length > 0) ?? links[0];
  const target = row ?? host.ownerDocument.querySelector<HTMLElement>('h1');
  target?.setAttribute('tabindex', '-1');
  target?.focus();
}

/** After a success: the button or field that had the focus may be gone or off; the page heading takes it then. */
export function focusHeadingIfLost(host: HTMLElement): void {
  const active = host.ownerDocument.activeElement;
  const lost =
    !active ||
    active === host.ownerDocument.body ||
    active.closest('dialog:not([open])') !== null ||
    active.matches(':disabled');
  if (lost) focusCustomerList(host, null);
}
