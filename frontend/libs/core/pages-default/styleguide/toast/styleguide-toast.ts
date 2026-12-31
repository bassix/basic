import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Button, ToastItem, type ToastKind, ToastService } from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';

/** Components: the toast, a short message in the live region of the page shell. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, StyleguideNotes, StyleguideSection, ToastItem, TranslocoPipe],
  selector: 'bx-styleguide-toast',
  styleUrl: './styleguide-toast.scss',
  templateUrl: './styleguide-toast.html',
})
export class StyleguideToast {
  protected readonly kinds: readonly ToastKind[] = ['info', 'success', 'warning', 'error'];
  /** The kinds whose sample (a toast without a timer, for comparing the kinds) the visitor has dismissed. */
  protected readonly dismissed = signal<readonly ToastKind[]>([]);
  protected readonly toastNotes = ['live', 'focus', 'time', 'pause', 'place'].map(
    key => `styleguide.overlays.notes.toast.${key}`,
  );
  protected readonly toastCode = `// once in the page shell
<bx-toast-region />

// anywhere
private readonly toasts = inject(ToastService);

this.toasts.show('Message sent.', { kind: 'success' });
this.toasts.show('Saved as a draft.', { duration: 0 });
this.toasts.show('Marked as done.', {
  kind: 'success', duration: 8000,
  action: { label: 'Undo', run: () => restorePreviousState() }
});`;

  protected readonly snackbarCode =
    `// the save confirmation: centred at the bottom, above a sticky form footer
this.toasts.show('Your profile has been saved.', { kind: 'success', snackbar: true });`;

  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  protected saved(): void {
    this.toasts.show(this.transloco.translate('styleguide.overlays.snackbar.message'), {
      kind: 'success',
      snackbar: true,
    });
  }

  protected showAction(): void {
    this.toasts.show(this.transloco.translate('styleguide.overlays.toast.messages.success'), {
      kind: 'success',
      duration: 8000,
      action: {
        label: this.transloco.translate('styleguide.overlays.toast.undo'),
        run: () => this.show('info'),
      },
    });
  }

  protected dismiss(kind: ToastKind): void {
    this.dismissed.update(kinds => [...kinds, kind]);
  }

  protected show(kind: ToastKind): void {
    this.toasts.show(this.transloco.translate(`styleguide.overlays.toast.messages.${kind}`), {
      kind,
    });
  }
}
