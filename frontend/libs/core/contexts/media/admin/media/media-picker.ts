import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  linkedSignal,
  model,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MediaAdminApi, type MediaAsset, type MediaKind, toApiError } from '@basic/api';
import { Alert, Button, Dialog } from '@basic/components';
import { DEFAULT_LOCALE, isLocale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { MediaBrowser } from './media-browser';
import { mediaKindText, mediaLabel } from './media-data';

/** Reusable dialog for a form: search, inline upload and ready-only selection. The caller owns its field. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, Button, Dialog, MediaBrowser, TranslocoPipe],
  selector: 'bx-media-picker',
  host: { '(submit)': '$event.stopPropagation()' },
  template: `<bx-dialog placement="fullscreen" [heading]="(kind() === 'document' ? 'media.chooseDocument' : multiple() ? 'media.chooseMany' : 'media.choose') | transloco" [open]="open()" (openChange)="open.set($event)">
    @if (open()) { <bx-media-browser [permissions]="permissions()" [userId]="userId()" [choosing]="true" [choosingKind]="kind()" [multiple]="multiple() && kind() === 'image'" [picked]="picked()" [checkingSelection]="busy()" (updated)="updatePicked($event)" (toggled)="toggle($event)" (chosen)="choose($event)" /> }
    @if (refusedName() && permissions().includes('media.read')) {
      <bx-alert tone="error">{{ 'media.linkRefused' | transloco: { name: refusedName() } }}</bx-alert>
    } @else if (error()) { <bx-alert tone="error">{{ kindText(error()) | transloco }}</bx-alert> }
    <ng-container dialog-actions>
      @if (multiple() && open()) {
        <span role="status" aria-live="polite" aria-atomic="true">{{ 'media.selectedCount' | transloco: { count: picked().length } }}</span>
        @if (limitReached()) { <p role="alert">{{ 'media.selectionLimit' | transloco: { max: max() } }}</p> }
        <bx-button variant="secondary" (click)="open.set(false)">{{ 'media.cancel' | transloco }}</bx-button>
        <bx-button [loading]="checking()" [disabled]="busy() || !picked().length || !permissions().includes('media.read')" (click)="confirm()">{{ 'media.confirm' | transloco }}</bx-button>
      }
    </ng-container>
  </bx-dialog>`,
})
export class MediaPicker {
  private readonly api = inject(MediaAdminApi);
  private readonly text = inject(TranslocoService);
  protected readonly refusedName = linkedSignal(() => {
    this.open();
    this.userId();
    this.permissions();
    return '';
  });
  private refuseDocument(item: MediaAsset): void {
    const lang = this.text.getActiveLang();
    this.refusedName.set(
      mediaLabel(item, isLocale(lang) ? lang : DEFAULT_LOCALE) ||
        this.text.translate<string>('media.untitled'),
    );
  }
  private readonly destroy = inject(DestroyRef);
  protected readonly checking = signal(false);
  /** Toggles accepted but not yet applied: each is checked and applied in order, none is dropped. */
  private readonly pending = signal(0);
  private queue: Promise<unknown> = Promise.resolve();
  protected readonly busy = computed(() => this.checking() || this.pending() > 0);
  protected readonly error = linkedSignal(() => {
    this.open();
    return '';
  });
  public readonly userId = input('');
  public readonly open = model(false);
  public readonly permissions = input.required<readonly string[]>();
  public readonly selected = output<MediaAsset>();
  public readonly multiple = input(false);
  /** Images by default. A caller that links a document in a text asks for documents; they are picked one at a time. */
  public readonly kind = input<MediaKind>('image');
  public readonly max = input<number | undefined>();
  public readonly selectedMany = output<MediaAsset[]>();
  protected readonly picked = linkedSignal<MediaAsset[]>(() => {
    this.open();
    return [];
  });
  protected readonly limitReached = linkedSignal(() => {
    this.open();
    return false;
  });

  protected kindText(key: string): string {
    return mediaKindText(key, this.kind());
  }

  protected updatePicked(item: MediaAsset): void {
    this.picked.update(items =>
      items.flatMap(row =>
        row.id === item.id
          ? item.trashed === true || item.status !== 'ready'
            ? []
            : [item]
          : [row],
      ),
    );
  }

  protected toggle(item: MediaAsset): Promise<void> {
    this.pending.update(count => count + 1);
    const run = this.queue.then(() => this.applyToggle(item));
    this.queue = run.then(
      () => this.pending.update(count => count - 1),
      () => this.pending.update(count => count - 1),
    );
    return run;
  }

  private async applyToggle(item: MediaAsset): Promise<void> {
    if (item.trashed) {
      this.error.set('media.trash.reference');
      return;
    }
    if (
      !this.open() ||
      !this.multiple() ||
      !this.permissions().includes('media.read') ||
      item.trashed ||
      item.kind !== 'image' ||
      item.status !== 'ready'
    )
      return;
    const items = this.picked();
    if (items.some(row => row.id === item.id)) {
      this.picked.set(items.filter(row => row.id !== item.id));
    } else {
      const max = this.max();
      if (max !== undefined && items.length >= max) {
        this.limitReached.set(true);
        return;
      }
      const fresh = await this.validate([item]);
      if (fresh === null) return;
      this.picked.update(current => [...current, ...fresh]);
    }
    this.limitReached.set(false);
  }

  protected async confirm(): Promise<void> {
    if (
      !this.open() ||
      !this.multiple() ||
      !this.permissions().includes('media.read') ||
      !this.picked().length ||
      this.picked().some(item => item.trashed === true || item.status !== 'ready')
    )
      return;
    const max = this.max();
    if (max !== undefined && this.picked().length > max) {
      this.limitReached.set(true);
      return;
    }
    const fresh = await this.validate(this.picked());
    if (fresh === null) return;
    this.selectedMany.emit(fresh);
    this.open.set(false);
  }

  protected async choose(item: MediaAsset): Promise<void> {
    if (this.multiple()) return;
    if (item.trashed && this.kind() === 'document' && this.permissions().includes('media.read')) {
      this.refuseDocument(item);
      return;
    }
    if (item.trashed) {
      this.error.set('media.trash.reference');
      return;
    }
    if (
      this.open() &&
      !item.trashed &&
      item.kind === this.kind() &&
      item.status === 'ready' &&
      this.permissions().includes('media.read')
    ) {
      const fresh = await this.validate([item]);
      const selected = fresh?.[0];
      if (!selected) return;
      this.selected.emit(selected);
      this.open.set(false);
    }
  }
  /** Re-read at selection and confirmation: another operator may have trashed a loaded tile. */
  private async validate(items: readonly MediaAsset[]): Promise<MediaAsset[] | null> {
    if (this.checking()) return null;
    const account = this.userId();
    const selection = this.picked();
    this.checking.set(true);
    this.refusedName.set('');
    this.error.set('');
    try {
      const fresh = await Promise.all(
        items.map(item =>
          firstValueFrom(this.api.get(item.id).pipe(takeUntilDestroyed(this.destroy))),
        ),
      );
      if (
        !this.open() ||
        selection !== this.picked() ||
        account !== this.userId() ||
        !this.permissions().includes('media.read')
      )
        return null;
      const invalid = fresh.filter(
        item => item.trashed === true || item.kind !== this.kind() || item.status !== 'ready',
      );
      if (invalid.length) {
        if (this.kind() === 'document' && invalid[0]?.trashed) {
          this.refuseDocument(invalid[0]);
          return null;
        }
        this.picked.update(current =>
          current.filter(item => !invalid.some(row => row.id === item.id)),
        );
        this.error.set(
          invalid.some(item => item.trashed) ? 'media.trash.reference' : 'media.readyOnly',
        );
        return null;
      }
      return fresh;
    } catch (error: unknown) {
      if (
        !this.destroy.destroyed &&
        this.open() &&
        account === this.userId() &&
        selection === this.picked() &&
        this.permissions().includes('media.read')
      ) {
        if (this.kind() === 'document' && items[0] && toApiError(error).status === 404)
          this.refuseDocument(items[0]);
        else this.error.set('media.error.load');
      }
      return null;
    } finally {
      this.checking.set(false);
    }
  }
}
