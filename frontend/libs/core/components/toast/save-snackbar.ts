import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  afterNextRender,
  effect,
  inject,
  signal,
} from '@angular/core';
import {
  MatSnackBar,
  MatSnackBarModule,
  type MatSnackBarRef,
  type TextOnlySnackBar,
} from '@angular/material/snack-bar';
import { TranslocoService } from '@jsverse/transloco';

import { ToastService } from './toast-service';

/**
 * Save confirmations share Material's single, polite snackbar and never take focus from the form. They appear centred
 * at the bottom of the page at every width at one constant offset (`_save-snackbar.scss`): high enough to clear the
 * standard sticky action bar, the same on every page and while scrolling, never measured. The upload dock lifts it.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatSnackBarModule],
  selector: 'bx-save-snackbar',
  template: '',
})
export class SaveSnackbar {
  private readonly toasts = inject(ToastService);
  private readonly snackbar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  constructor() {
    const injector = inject(Injector);
    const destroy = inject(DestroyRef);

    afterNextRender(() => {
      let lastId: number | undefined;
      const active = signal<MatSnackBarRef<TextOnlySnackBar> | undefined>(undefined);

      effect(
        () => {
          const toast = this.toasts
            .toasts()
            .filter(item => item.snackbar)
            .at(-1);

          if (toast === undefined || toast.id === lastId) {
            return;
          }

          const previous = active();

          if (previous !== undefined) {
            // Material attaches a new container before the old one's exit animation finishes.
            previous.dismiss();

            return;
          }

          lastId = toast.id;
          for (const pending of this.toasts.toasts()) {
            if (pending.snackbar && pending.id !== toast.id) {
              this.toasts.dismiss(pending.id);
            }
          }
          const ref = this.snackbar.open(toast.message, this.transloco.translate('toast.dismiss'), {
            duration: toast.duration,
            horizontalPosition: 'center',
            verticalPosition: 'bottom',
            panelClass: 'bx-save-snackbar',
          });

          active.set(ref);
          ref.onAction().subscribe(() => ref.dismiss());
          ref.afterDismissed().subscribe(() => {
            active.set(undefined);
            this.toasts.dismiss(toast.id);
          });
        },
        { injector },
      );
      destroy.onDestroy(() => this.snackbar.dismiss());
    });
  }
}
