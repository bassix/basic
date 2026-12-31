import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  model,
  signal,
} from '@angular/core';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { Dialog } from '../dialog/dialog';
import { IconButton } from '../icon-button/icon-button';

/** One image of the viewer: the largest public rendition and its alt text, which is also the caption. */
export interface LightboxItem {
  readonly src: string;
  readonly alt: string;
}

/**
 * The image viewer of a content gallery (issue 1254), built on `bx-dialog` (native modal `<dialog>`: page behind is
 * inert, Tab stays inside, Escape closes, focus returns to the opener). It adds the image, previous and next (buttons
 * and arrow keys; stepping past either end wraps around), a close on a click next to the image and the lock of the
 * page scroll while it is open. `src` is bound as a normal image URL, so Angular's own URL sanitizer still applies.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Dialog, IconButton, TranslocoPipe],
  selector: 'bx-lightbox',
  styleUrl: './lightbox.scss',
  templateUrl: './lightbox.html',
})
export class Lightbox {
  public readonly items = input.required<readonly LightboxItem[]>();
  public readonly index = model(0);
  public readonly open = model(false);

  protected readonly current = computed<LightboxItem | undefined>(() => this.items()[this.index()]);
  protected readonly position = computed(() => ({
    position: this.index() + 1,
    total: this.items().length,
  }));
  protected readonly heading = signal('');
  protected readonly announcement = signal('');

  private readonly document = inject(DOCUMENT);
  private readonly texts = inject(TranslocoService);
  private announcedIndex: number | null = null;
  private lockedOverflow: string | null = null;

  constructor() {
    effect(() => (this.open() ? this.lock() : this.unlock()));
    effect(() => {
      const open = this.open();
      const index = this.index();
      const position = this.texts.translate<string>('lightbox.position', this.position());
      if (!open) {
        this.announcedIndex = null;
        this.announcement.set('');
      } else if (this.announcedIndex === null) {
        this.heading.set(position);
        this.announcement.set('');
        this.announcedIndex = index;
      } else if (this.announcedIndex !== index) {
        const alt = this.current()?.alt;
        this.announcement.set(position + (alt ? `. ${alt}` : ''));
        this.announcedIndex = index;
      }
    });
    inject(DestroyRef).onDestroy(() => this.unlock());
  }

  protected step(by: number): void {
    const total = this.items().length;

    if (total > 0) {
      this.index.set((this.index() + by + total) % total);
    }
  }

  protected onKey(event: KeyboardEvent): void {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      this.step(event.key === 'ArrowLeft' ? -1 : 1);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      this.index.set(event.key === 'Home' ? 0 : Math.max(0, this.items().length - 1));
    }
  }

  /** A click on the empty stage, not on the image or a button, is a click on the backdrop. */
  protected onStage(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.open.set(false);
    }
  }

  private lock(): void {
    if (this.lockedOverflow === null) {
      this.lockedOverflow = this.document.body.style.overflow;
      this.document.body.style.overflow = 'hidden';
    }
  }

  private unlock(): void {
    if (this.lockedOverflow !== null) {
      this.document.body.style.overflow = this.lockedOverflow;
      this.lockedOverflow = null;
    }
  }
}
