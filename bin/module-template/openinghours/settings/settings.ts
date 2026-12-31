import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ProjectModuleApi } from '@basic/api';
import { Button, ErrorState, Skeleton } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { type Hours, readHours } from '../status/status';

@Component({
  selector: 'bx-openinghours-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, ErrorState, Skeleton, TranslocoPipe],
  template: `
    @if (hours.error() || failed()) {
      <bx-error-state [level]="2" [problem]="{title: ('project.openinghours.error' | transloco)}">
        <bx-button actions variant="secondary" (click)="reload()">
          {{ 'project.openinghours.retry' | transloco }}
        </bx-button>
      </bx-error-state>
    } @else if (hours.hasValue()) {
      <p role="status">
        {{ (hours.value().open ? 'project.openinghours.open' : 'project.openinghours.closed') | transloco }}
      </p>
      @if (session.can('project.openinghours.write')) {
        <bx-button [loading]="saving()" [disabled]="saving()" (click)="save(!hours.value().open)">
          {{ (hours.value().open ? 'project.openinghours.closeNow' : 'project.openinghours.openNow') | transloco }}
        </bx-button>
      }
    } @else {
      <bx-skeleton [lines]="2" />
    }
  `,
})
export class Settings {
  private readonly api = inject(ProjectModuleApi);
  protected readonly session = inject(AdminSession);
  protected readonly hours = rxResource({ stream: () => readHours(this.api) });
  protected readonly saving = signal(false);
  protected readonly failed = signal(false);

  protected reload(): void {
    this.failed.set(false);
    this.hours.reload();
  }

  protected async save(open: boolean): Promise<void> {
    if (this.saving() || !this.session.can('project.openinghours.write')) return;
    this.saving.set(true);
    try {
      this.hours.set(
        await firstValueFrom(this.api.put<Hours>('openinghours', ['settings'], { open })),
      );
    } catch {
      this.failed.set(true);
    } finally {
      this.saving.set(false);
    }
  }
}
