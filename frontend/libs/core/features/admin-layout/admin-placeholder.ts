import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * The page of an area whose package has not landed yet: the layout shows its heading and breadcrumb, this says that
 * the content follows. Each page package replaces it on its route in `app.routes.ts`.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  selector: 'bx-admin-placeholder',
  template: `<p class="note">{{ 'admin.placeholder' | transloco }}</p>`,
  styleUrl: './admin-placeholder.scss',
})
export class AdminPlaceholder {}
