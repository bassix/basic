import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { SaveSnackbar } from './save-snackbar';
import { ToastItem } from './toast-item';
import { ToastService } from './toast-service';

/**
 * The place where toasts appear: a live region (`role="status"`, polite) that is part of the page from the start,
 * because a screen reader announces only changes of a region it already knows. Put it once into the page shell.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  // the space a form's sticky action bar takes at the bottom of the viewport (ToastClearance, issue 462)
  host: { '[style.--bx-toast-lift]': 'toasts.clearance() + "px"' },
  imports: [SaveSnackbar, ToastItem, TranslocoPipe],
  selector: 'bx-toast-region',
  styleUrl: './toast-region.scss',
  template: `<div class="region" role="status" aria-live="polite">
    <!-- Prefetch after bootstrap so the first ordinary toast normally needs no chunk request. -->
    @defer (when hasToast(); prefetch on idle) {
    @for (toast of toasts.toasts(); track toast.id) {
    @if (!toast.snackbar) {
    <bx-toast [toast]="toast" (dismissed)="toasts.dismiss(toast.id)" />
    }
    }
    } @error {
    <!-- Keep fallback messages until dismissed: no timers or deferred component dependencies. -->
    @for (toast of toasts.toasts(); track toast.id) {
    @if (!toast.snackbar) {
    <div class="fallback" [attr.data-kind]="toast.kind">
      <p><strong>{{ 'toast.' + toast.kind | transloco }}</strong> {{ toast.message }}</p>
      <button type="button" [attr.aria-label]="'toast.dismiss' | transloco" (click)="toasts.dismiss(toast.id)">
        {{ 'toast.dismiss' | transloco }}
      </button>
    </div>
    }
    }
    }
  </div>
  @defer (when hasSnackbar()) {
    <bx-save-snackbar />
  }`,
})
export class ToastRegion {
  protected readonly toasts = inject(ToastService);
  protected readonly hasToast = computed(() => this.toasts.toasts().some(toast => !toast.snackbar));
  protected readonly hasSnackbar = computed(() =>
    this.toasts.toasts().some(toast => toast.snackbar),
  );
}
