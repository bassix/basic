import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  model,
  output,
} from '@angular/core';
import { ADMIN_PROFILES, type AdminProfile } from '@basic/api';
import { Checkbox, FormFieldWrapper, Icon, UniqueId } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * The profile choice of the invite and profile dialogs (R-32-31 step 1, R-22-12): one checkbox per profile in a
 * group with a legend, nothing preselected by this component, and a warning on the administrator profile, so it is
 * only chosen on purpose. The error of the group (no profile chosen) is read with the group and announced.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Checkbox, FormFieldWrapper, Icon, TranslocoPipe],
  selector: 'bx-admin-profile-choice',
  styleUrl: './profile-choice.scss',
  templateUrl: './profile-choice.html',
})
export class ProfileChoice {
  public readonly selected = model<readonly AdminProfile[]>([]);
  public readonly error = input<string>();
  public readonly customer = input(false);
  public readonly staffLocked = input(false);
  /** Emits when a checkbox loses focus. */
  public readonly touch = output<void>();

  protected readonly profiles = computed<readonly AdminProfile[]>(() =>
    this.customer() ? [...ADMIN_PROFILES, 'ROLE_CUSTOMER'] : ADMIN_PROFILES,
  );
  protected readonly errorId = inject(UniqueId).next('bx-profile-error');

  /** A profile that is held and not shown here stays: the server erases the customer data with that profile. */
  protected toggle(profile: AdminProfile, checked: boolean): void {
    const others = this.selected().filter(item => item !== profile);
    const every: readonly AdminProfile[] = [...ADMIN_PROFILES, 'ROLE_CUSTOMER'];

    this.selected.set(
      checked ? every.filter(item => item === profile || others.includes(item)) : others,
    );
  }
}
