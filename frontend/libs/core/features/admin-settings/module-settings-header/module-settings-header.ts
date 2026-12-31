import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ModulesAdminApi } from '@basic/api';
import { Badge, Button } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { catchError, of } from 'rxjs';

import { moduleName } from '../../admin-modules/modules-data';

@Component({
  selector: 'bx-module-settings-header',
  imports: [Badge, Button, RouterLink, TranslocoPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './module-settings-header.html',
  styleUrl: './module-settings-header.scss',
})
export class ModuleSettingsHeader {
  public readonly module = input.required<string>();
  /** A platform module has no switch: it is always on. */
  public readonly always = input(false);
  protected readonly manage = inject(AdminSession).can('modules.read');
  private readonly api = inject(ModulesAdminApi);
  private readonly modules = toSignal(
    this.manage ? this.api.list().pipe(catchError(() => of([]))) : of([]),
  );
  private readonly texts = inject(TranslocoService);

  protected name(id: string): string {
    return moduleName(id, key => this.texts.translate(key) !== key);
  }

  protected dependencies(): readonly string[] {
    return this.modules()?.find(item => item.id === this.module())?.requires ?? [];
  }
}
