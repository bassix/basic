import { isPlatformBrowser } from '@angular/common';
import { ElementRef, PLATFORM_ID, afterNextRender, inject } from '@angular/core';

type NativeControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

interface Edit {
  readonly control: NativeControl;
  readonly value: string;
  readonly checked?: boolean;
}

/**
 * Capture edits before the control's first binding overwrites the server DOM. Event replay retains targets, not
 * their values. Replaying a restored native input/change after rendering takes the ordinary model/validation path.
 * Only dirty editable controls are adopted; tokens, file inputs and untouched server defaults stay authoritative.
 * The snapshot exists only until this render, including passwords: it is never serialized or stored in a service.
 */
export function injectHydratedValues(selector = 'input, textarea, select'): void {
  if (!isPlatformBrowser(inject(PLATFORM_ID))) return;
  const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  const edits = Array.from(host.querySelectorAll<NativeControl>(selector))
    .map(edited)
    .filter((edit): edit is Edit => edit !== null);
  if (edits.length === 0) return;

  afterNextRender(() => {
    for (const { control, value, checked } of edits) {
      if (!control.isConnected) continue;
      control.value = value;
      if (control instanceof HTMLInputElement && checked !== undefined) control.checked = checked;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
}

function edited(control: NativeControl): Edit | null {
  if (control instanceof HTMLInputElement) {
    if (['hidden', 'file', 'submit', 'reset', 'button'].includes(control.type)) return null;
    if (control.type === 'checkbox' || control.type === 'radio') {
      const dirty = control.checked !== control.defaultChecked;
      // An unchecked radio emits no selection; its newly selected sibling carries the group's value.
      return dirty && (control.type === 'checkbox' || control.checked)
        ? { control, value: control.value, checked: control.checked }
        : null;
    }
  }
  const initial =
    control instanceof HTMLSelectElement
      ? (Array.from(control.options).find(option => option.defaultSelected)?.value ??
        control.options[0]?.value ??
        '')
      : control.defaultValue;
  return control.value !== initial ? { control, value: control.value } : null;
}
