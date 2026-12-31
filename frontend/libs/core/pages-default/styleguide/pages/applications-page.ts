import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Badge, injectLocale } from '@basic/components';
import { administrationSignInAddress } from '@basic/templates';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideLayout } from '../layout/styleguide-layout';

/**
 * `/:lang/styleguide/applications`: the applications the starter composes from the layers, and the planned customer
 * area as a teaser without code (stakeholder decision 2026-11-03: a minimal account, no shop).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Badge, RouterLink, StyleguideLayout, TranslocoPipe],
  selector: 'bx-styleguide-applications-page',
  styleUrl: './applications-page.scss',
  templateUrl: './applications-page.html',
})
export class ApplicationsPage {
  protected readonly locale = injectLocale();
  protected readonly signIn = computed(() => administrationSignInAddress(this.locale()));
  /** What the planned customer account covers, and nothing more for v1.0.0. */
  protected readonly customerScope = ['register', 'password', 'profile', 'privacy'] as const;
}
