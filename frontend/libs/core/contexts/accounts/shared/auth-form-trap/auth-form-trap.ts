import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { type FormToken } from '@basic/api';

import { injectHydratedValues } from '../../../../components/form-field/hydrated-values';

/**
 * The machine part of an anonymous auth form (R-95-10/11): the signed form token as hidden fields and the honeypot,
 * which is not shown, not read, not reached with Tab and not filled by the browser or a password manager. It sits
 * after the credential fields and its DOM name (`site_ref`) does not look like a credential; the API member stays `hp`.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-auth-form-trap',
  styleUrl: './auth-form-trap.scss',
  template: `@if (token(); as current) {
    <input type="hidden" name="ts0" [value]="current.ts0" />
    <input type="hidden" name="ts" [value]="current.ts" />
    <input type="hidden" name="nonce" [value]="current.nonce" />
    <input type="hidden" name="sig" [value]="current.sig" />
    }
    <input
      class="hp"
      type="text"
      name="site_ref"
      tabindex="-1"
      autocomplete="off"
      data-1p-ignore
      data-lpignore="true"
      data-bwignore
      data-form-type="other"
      aria-hidden="true"
      [value]="hp()"
      (input)="update($event)"
    />`,
})
export class AuthFormTrap {
  public readonly token = input<FormToken | null>(null);
  /** The honeypot: sent as the field was left, empty by a person. */
  public readonly hp = model('');

  constructor() {
    injectHydratedValues();
  }

  protected update(event: Event): void {
    this.hp.set((event.target as HTMLInputElement).value);
  }
}
