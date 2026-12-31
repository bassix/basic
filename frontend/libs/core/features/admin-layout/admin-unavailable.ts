import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { Button } from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { policyFor } from './admin-modules';
import { AdminPageActions } from './admin-page-label';
import { projectModuleName } from './project-modules';

const GENERIC_NAME = 'admin.moduleNames.generic';

/** The inactive page is never created; the notice reuses the frame's access notice. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminPageActions, Button, TranslocoPipe],
  selector: 'bx-admin-unavailable',
  template: `<p class="note">
    {{ 'admin.unavailable.admin' | transloco: { name: (name() | transloco) } }}
  </p><p>{{"admin.settings.off"|transloco}}</p>
  <bx-button *bxAdminPageActions variant="tertiary" (click)="back()">{{ 'admin.unavailable.back' | transloco }}</bx-button>`,
  styleUrl: './admin-forbidden.scss',
})
export class AdminUnavailable {
  private readonly router = inject(Router);
  private readonly texts = inject(TranslocoService);
  private readonly query = toSignal(inject(ActivatedRoute).queryParamMap);

  protected name(): string {
    const module = this.query()?.get('module') ?? '';

    if (policyFor(module)) return `admin.moduleNames.${module}`;

    // The address names the module, so only a name the build-out really wrote is shown, never the id or a key.
    const key = `project.${projectModuleName(module) ?? ''}.name`;
    const written = Object.hasOwn(this.texts.getTranslation(this.texts.getActiveLang()), key);

    return written ? key : GENERIC_NAME;
  }

  protected back(): void {
    void this.router.navigate(['/']);
  }
}
