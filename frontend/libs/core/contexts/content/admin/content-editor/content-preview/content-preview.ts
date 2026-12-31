import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EditorPagesApi, type PageBlock, type PreviewBlock } from '@basic/api';
import {
  Alert,
  BlockPreviewFrame,
  BlockPreviewTexts,
  Blocks,
  blockWide,
  Button,
  Dialog,
  PREVIEW_WIDTHS,
  type PreviewWidth,
} from '@basic/components';
import { type Locale } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { adminMutation } from '../../../../../features/admin-layout/admin-save-recovery/admin-save-failure';

/** Unsaved public preview; each editor supplies its own write-permission gate. */
@Component({
  selector: 'bx-content-preview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, BlockPreviewFrame, BlockPreviewTexts, Blocks, Button, Dialog, TranslocoPipe],
  templateUrl: './content-preview.html',
  styleUrl: './content-preview.scss',
})
export class ContentPreview {
  public readonly locale = input.required<Locale>();
  public readonly contents =
    input.required<
      readonly ({ readonly contentId: string } | { readonly blocks: readonly PageBlock[] })[]
    >();
  public readonly disabled = input(false);
  public readonly permitted = input(false);
  public readonly loadingChange = output<boolean>();
  public readonly failed = output<void>();
  private readonly api = inject(EditorPagesApi);
  private readonly destroy = inject(DestroyRef);
  private readonly opener = viewChild<Button, ElementRef<HTMLElement>>(Button, {
    read: ElementRef,
  });
  protected readonly open = signal(false);
  protected readonly loading = signal(false);
  protected readonly blocks = signal<readonly PreviewBlock[]>([]);
  /** With a wide block the preview shows the columns of the page, as the website does. */
  protected readonly wide = computed(() => this.blocks().some(blockWide));
  protected readonly width = signal<PreviewWidth>(1440);
  protected readonly widths = PREVIEW_WIDTHS;

  protected async preview(): Promise<void> {
    if (this.disabled() || this.loading() || !this.permitted() || this.contents().length === 0)
      return;
    this.loading.set(true);
    this.loadingChange.emit(true);
    try {
      const result = await firstValueFrom(
        adminMutation(this.api.preview(this.locale(), this.contents()), 'outcome').pipe(
          takeUntilDestroyed(this.destroy),
        ),
      );
      this.blocks.set(result.contents.flatMap(row => row.blocks));
      this.open.set(true);
    } catch {
      if (!this.destroy.destroyed) this.failed.emit();
    } finally {
      this.loading.set(false);
      this.loadingChange.emit(false);
    }
  }

  protected closed(): void {
    this.opener()?.nativeElement.querySelector('button')?.focus();
  }
}
