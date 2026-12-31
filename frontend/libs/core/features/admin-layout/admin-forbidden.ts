import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { AdminPageActions } from './admin-page-label';

/**
 * The notice in place of a page or an answer the account may not see (403, R-32-13): the layout shows its heading,
 * this says why and leads back to the dashboard. It shows nothing of the refused page.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminPageActions, RouterLink, TranslocoPipe],
  selector: 'bx-admin-forbidden',
  template: `<p class="note">{{ 'admin.forbidden.text' | transloco }}</p>
    <a *bxAdminPageActions class="link" routerLink="/">{{ 'admin.forbidden.back' | transloco }}</a>`,
  styleUrl: './admin-forbidden.scss',
})
export class AdminForbidden {}
