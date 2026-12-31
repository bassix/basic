import { ChangeDetectionStrategy, Component, inject, viewChild } from '@angular/core';
import { AdminSaveRecovery, Avatar, Badge } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AccountDetails, STAFF_PROFILE } from '@basic/contexts/accounts/shared';
import { TranslocoPipe } from '@jsverse/transloco';

import {
  AdminSaveFailure,
  adminMutation,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';

@Component({
  selector: 'bx-admin-profile',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminSaveRecovery, Avatar, Badge, AccountDetails, TranslocoPipe],
  providers: [{ provide: STAFF_PROFILE, useExisting: AdminProfile }],
  templateUrl: './profile.html',
  styleUrl: './profile.scss',
})
export class AdminProfile {
  public readonly recovery = new AdminSaveFailure();
  public readonly mutate = adminMutation;
  public readonly session = inject(AdminSession);
  private readonly profile = viewChild(AccountDetails);
  public canLeave(): boolean | Promise<boolean> {
    return this.profile()?.canLeave() ?? true;
  }
}
