import {
  computed,
  Injectable,
  InjectionToken,
  inject,
  resource,
  type Signal,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ModuleState } from '@basic/api';
import type { ProblemDetails } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { TranslocoService } from '@jsverse/transloco';

import {
  type AdminModuleDescriptor,
  PROJECT_ADMIN_HOMES,
  STARTER_ADMIN_MODULES,
} from '../admin-layout/admin-modules';

import { loadProblem } from './dashboard-data';
import { KPI, type KpiEntry } from './kpi-data';

export const DASHBOARD_MODULES = new InjectionToken<readonly AdminModuleDescriptor[]>(
  'Dashboard modules',
  {
    providedIn: 'root',
    factory: () => [...STARTER_ADMIN_MODULES, ...inject(PROJECT_ADMIN_HOMES)],
  },
);

@Injectable()
export class DashboardTiles {
  private readonly modules = inject(ModuleState);
  private readonly session = inject(AdminSession);
  private readonly homes = inject(DASHBOARD_MODULES);
  private readonly tiles = this.homes
    .flatMap(home => {
      const tile = home.dashboardTile;
      if (!tile) return [];
      const visible = computed(
        () =>
          this.modules.active(home.module) &&
          (!home.policy?.requiresContentModel ||
            this.session.me()?.contentModel === home.policy.requiresContentModel) &&
          this.session.can(tile.permission) &&
          (tile.slot !== 'mail' || this.session.can(KPI.mail.permission)),
      );
      const component = resource({
        params: () => (visible() ? true : undefined),
        loader: () => tile.loadComponent(),
      });
      return [{ ...tile, label: home.label, icon: home.icon, visible, component }];
    })
    .sort((a, b) => a.order - b.order);

  public readonly visible = computed(() => this.tiles.filter(tile => tile.visible()));
  public readonly mailAvailable = computed(() =>
    this.homes.some(
      home => home.dashboardTile?.slot === 'mail' && this.modules.active(home.module),
    ),
  );
  public readonly activity = signal<DashboardActivity | null>(null);
}

export interface DashboardActivity {
  readonly heading: string;
  readonly empty: string;
  readonly open: string;
  readonly route: string;
  readonly entries: Signal<readonly KpiEntry[]>;
  readonly isLoading: Signal<boolean>;
  readonly error: Signal<unknown>;
  reload(): void;
}

export function injectProblem(): (error: unknown) => ProblemDetails | null {
  const transloco = inject(TranslocoService);
  const lang = toSignal(transloco.langChanges$);
  return error => {
    lang();
    return error === undefined || error === null
      ? null
      : loadProblem(error, key => transloco.translate(key));
  };
}
