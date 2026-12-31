import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { ModuleState } from '@basic/api';
import { Button, EmptyState } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { blogModule } from '@basic/contexts/blog/metadata';
import { TranslocoPipe } from '@jsverse/transloco';

import { AdminPageActions } from '../admin-layout/admin-page-label';

import { AdminKpis } from './admin-kpis';
import { DashboardTiles } from './dashboard-tile';
import { KPI } from './kpi-data';

/**
 * The start page of the admin (R-32-20): the key figures, the system status and the website usage,
 * grouped as content and media, then communication, followed by system status, recent activity and usage. A tile the
 * account may not see is not created, so its data is never requested. The navigation carries the links to the
 * areas; the frame supplies the website link, date and heading.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, AdminPageActions, AdminKpis, EmptyState, TranslocoPipe],
  providers: [DashboardTiles],
  host: { '[class.empty]': '!hasTiles()' },
  selector: 'bx-admin-dashboard',
  styleUrl: './admin-dashboard.scss',
  template: `@if (canCreatePost()) {
    <bx-button *bxAdminPageActions icon="add" (click)="newPost()">{{ 'admin.pages.area.newPost' | transloco }}</bx-button>
  }
  @if (hasTiles()) {<bx-admin-kpis />} @else {
      <bx-empty-state [heading]="'admin.nav.dashboard' | transloco" [level]="2" icon="dashboard">
        {{ 'admin.dashboard.empty' | transloco }}
      </bx-empty-state>
    }`,
})
export class AdminDashboard {
  private readonly session = inject(AdminSession);
  private readonly modules = inject(ModuleState);
  private readonly router = inject(Router);
  protected readonly canCreatePost = computed(
    () =>
      this.session.me()?.contentModel === 'v4' &&
      this.modules.active(blogModule.id) &&
      this.session.can('page.read') &&
      this.session.can('page.write'),
  );
  protected newPost(): void {
    void this.router.navigateByUrl('/content/posts?create=post');
  }
  protected readonly tiles = inject(DashboardTiles).visible;
  protected readonly hasTiles = computed(
    () =>
      Object.values(KPI).some(({ permission }) => this.session.can(permission)) ||
      this.session.can('settings.identity.read') ||
      this.tiles().some(tile => !tile.supplemental),
  );
}
