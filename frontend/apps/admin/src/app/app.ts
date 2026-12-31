import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { OriginRefusal } from '@basic/api';
import { LoadFailure } from '@basic/features/load-failure';
import { StaleBuild } from '@basic/features/stale-build';

import { injectHydratedSubmit } from '../../../../libs/core/components/form-field/hydrated-submit';
import { OriginRefusalNotice } from '../../../../libs/core/components/origin-refusal-notice/origin-refusal-notice';

/** Admin shell. Pages and layout come from `libs/core` (R-32-04). */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LoadFailure, OriginRefusalNotice, RouterOutlet],
  selector: 'bx-admin-root',
  template: `@defer (when refusal.refused(); prefetch on idle) {
    <bx-origin-refusal-notice />
  } @error {
    @if (refusal.refused()) { <bx-load-failure [inline]="true" /> }
  }
  @if (stale.failed()) { <bx-load-failure [inline]="true" /> }
  <router-outlet />`,
})
export class App {
  protected readonly refusal = inject(OriginRefusal);
  protected readonly stale = inject(StaleBuild);

  constructor() {
    injectHydratedSubmit();
  }
}
