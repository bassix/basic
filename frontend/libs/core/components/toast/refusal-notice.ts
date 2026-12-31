import { Injectable, Injector, inject } from '@angular/core';
import { toApiError } from '@basic/api';
import { TranslocoService } from '@jsverse/transloco';

import { ToastService } from './toast-service';

/**
 * The one message that names why the server refused a change, for example because a backup is running. It appears
 * wherever the person is and stays until the same change is tried again: by its request (`clear`), or by the form
 * whose check may stop it before one (`dismiss`). A place that shows the cause itself, such as a dialog, takes it over;
 * a general "could not be saved" never stands beside it.
 */
@Injectable({ providedIn: 'root' })
export class RefusalNotice {
  private readonly toasts = inject(ToastService);
  private readonly injector = inject(Injector);
  private shown: { readonly id: number; readonly address: string } | null = null;

  /** Shows the text with this key for a refused request to `address`, in the place of an earlier one. */
  public show(text: string, address: string): void {
    this.clear();
    const message = this.injector.get(TranslocoService).translate<string>(text);
    const id = this.toasts.show(message, { kind: 'error' });
    this.shown = { id, address };
  }

  /** The message on the screen, for `dismiss`. */
  public current(): number | null {
    return this.shown?.id ?? null;
  }

  /** Takes this message away, and never a newer one of somebody else. */
  public dismiss(id: number): void {
    if (this.shown?.id === id) this.clear();
  }

  /** Whoever sends the request to `address` again has read the message. */
  public clear(address?: string): void {
    if (this.shown === null || (address !== undefined && address !== this.shown.address)) return;
    this.toasts.dismiss(this.shown.id);
    this.shown = null;
  }

  /** The key of the text that names the cause, for a place that shows it; `undefined` when the server named none. */
  public take(error: unknown): string | undefined {
    const { explanation } = toApiError(error);
    if (explanation !== undefined) this.clear();
    return explanation;
  }
}
