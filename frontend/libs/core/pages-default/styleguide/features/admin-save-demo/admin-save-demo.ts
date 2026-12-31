import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ApiError } from '@basic/api';
import { AdminSaveRecovery, SectionFooter } from '@basic/components';

import { AdminSaveFailure } from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';

/** One local recovery state per light/dark example, with no request or page reload. */
@Component({
  selector: 'bx-admin-save-demo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminSaveRecovery, SectionFooter],
  templateUrl: './admin-save-demo.html',
})
export class AdminSaveDemo {
  protected readonly failure = new AdminSaveFailure();
  constructor() {
    this.show();
  }
  protected show(): void {
    this.failure.capture(
      new ApiError(0, { code: 'mutation_timeout' }),
      () => this.show(),
      () => this.show(),
    );
  }
}
