import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ProjectModuleApi } from '@basic/api';
import { Badge, Button, Card, ErrorState, Skeleton } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom, type Observable } from 'rxjs';

export interface Hours {
  readonly open: boolean;
}

export function readHours(api: ProjectModuleApi): Observable<Hours> {
  return api.get<Hours>('openinghours', ['settings']);
}

export async function countClosed(api: ProjectModuleApi): Promise<number> {
  return (await firstValueFrom(readHours(api))).open ? 0 : 1;
}

@Component({
  selector: 'bx-openinghours-status',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Badge, Button, Card, ErrorState, Skeleton, TranslocoPipe],
  template: `
    <bx-card [heading]="'project.openinghours.name' | transloco" [level]="2">
      @if (hours.error()) {
        <bx-error-state [problem]="{title: ('project.openinghours.error' | transloco)}">
          <bx-button actions variant="secondary" (click)="hours.reload()">
            {{ 'project.openinghours.retry' | transloco }}
          </bx-button>
        </bx-error-state>
      } @else if (hours.hasValue()) {
        <bx-badge wrap [tone]="hours.value().open ? 'success' : 'neutral'">
          {{ (hours.value().open ? 'project.openinghours.open' : 'project.openinghours.closed') | transloco }}
        </bx-badge>
      } @else {
        <bx-skeleton [lines]="1" />
      }
    </bx-card>
  `,
})
export class Status {
  private readonly api = inject(ProjectModuleApi);
  protected readonly hours = rxResource({ stream: () => readHours(this.api) });
}
