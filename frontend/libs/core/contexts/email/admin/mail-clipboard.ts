import { DOCUMENT } from '@angular/common';
import { inject, signal } from '@angular/core';
import { ToastService } from '@basic/components';
import { TranslocoService } from '@jsverse/transloco';

/** Keep only the failed control's identifier. Never include copied values in feedback. */
export class MailClipboard {
  private readonly document = inject(DOCUMENT);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  public readonly failed = signal<string | null>(null);

  public async copy(value: string, key: string): Promise<void> {
    this.failed.set(null);
    try {
      const clipboard = this.document.defaultView?.navigator.clipboard;
      if (!clipboard) throw new Error('Clipboard unavailable');
      await clipboard.writeText(value);
      this.toast.show(this.transloco.translate('mail.copied'), {
        kind: 'success',
      });
    } catch {
      this.failed.set(key);
    }
  }
}
