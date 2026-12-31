import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import {
  Button,
  CookieNotice,
  ExternalMedia,
  Checkbox,
  Dialog,
  Drawer,
  FormFieldWrapper,
  IconButton,
  Input,
  Lightbox,
  type LightboxItem,
  ToastService,
  Tooltip,
} from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';

/** A portrait picture as a data URI, so the example needs no image file; it shows how much width the figure gets. */
const portrait = (hue: string, label: string): string =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1600"><rect width="1200" height="1600" fill="${hue}"/><rect x="80" y="80" width="1040" height="1440" fill="none" stroke="rgb(255,255,255)" stroke-width="16"/><text x="600" y="840" font-size="160" font-family="sans-serif" text-anchor="middle" fill="rgb(255,255,255)">${label}</text></svg>`,
  )}`;

const notes = (section: string, keys: readonly string[]): string[] =>
  keys.map(key => `styleguide.overlays.notes.${section}.${key}`);

/** Components: dialog, drawer, lightbox and tooltip. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Button,
    CookieNotice,
    ExternalMedia,
    Checkbox,
    Dialog,
    Drawer,
    FormFieldWrapper,
    IconButton,
    Input,
    Lightbox,
    StyleguideNotes,
    StyleguideSection,
    Tooltip,
    TranslocoPipe,
  ],
  selector: 'bx-styleguide-overlays',
  styleUrl: './styleguide-overlays.scss',
  templateUrl: './styleguide-overlays.html',
})
export class StyleguideOverlays {
  protected readonly dialogOpen = signal(false);
  protected readonly longDialogOpen = signal(false);
  protected readonly drawerOpen = signal(false);
  protected readonly formOpen = signal(false);
  protected readonly lightboxOpen = signal(false);
  protected readonly lightboxIndex = signal(0);
  protected readonly lightboxItems = signal<readonly LightboxItem[]>([]);

  protected readonly dialogNotes = notes('dialog', ['trap', 'escape', 'focus', 'name', 'scroll']);
  protected readonly drawerNotes = notes('drawer', ['same', 'trap', 'escape']);
  protected readonly lightboxNotes = notes('lightbox', ['keys', 'phone', 'original']);
  protected readonly tooltipNotes = notes('tooltip', ['trigger', 'describedby', 'escape', 'only']);

  protected readonly dialogCode = `<bx-button (click)="open.set(true)">Delete message</bx-button>

<bx-dialog heading="Delete message?" [(open)]="open">
  <p>The message is removed from your inbox.</p>
  <div dialog-actions>
    <bx-button variant="tertiary" (click)="open.set(false)">Cancel</bx-button>
    <bx-button variant="danger" (click)="remove()">Delete</bx-button>
  </div>
</bx-dialog>`;
  protected readonly dialogFormCode = `<bx-dialog heading="Invite a colleague" [(open)]="open">
  <form method="post" action="#" novalidate (submit)="$event.preventDefault()">
    <bx-form-field label="E-mail address" [required]="true" [error]="error()">
      <bx-input type="email" [(value)]="email" />
    </bx-form-field>
  </form>
  <div dialog-actions>
    <bx-button variant="tertiary" (click)="open.set(false)">Cancel</bx-button>
    <bx-button variant="secondary" (click)="saveDraft()">Save draft</bx-button>
    <bx-button icon="send" (click)="send()">Send invitation</bx-button>
  </div>
</bx-dialog>`;
  protected readonly drawerCode = `<bx-drawer heading="Filters" [(open)]="open">
  <bx-checkbox [(checked)]="inStock">In stock</bx-checkbox>
  <div dialog-actions>
    <bx-button (click)="open.set(false)">Show results</bx-button>
  </div>
</bx-drawer>`;
  protected readonly lightboxCode =
    `<bx-lightbox [items]="items" [(index)]="index" [(open)]="open" />

// items: { src: largest public rendition, alt: caption }[]`;
  protected readonly tooltipCode = `<bx-tooltip text="Prices include VAT.">
  <bx-icon-button icon="info" label="About the price" />
</bx-tooltip>`;

  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  /** Opens the viewer with its captions translated at that moment, as the pages do with the texts of their media. */
  protected openLightbox(): void {
    const translate = (key: string): string =>
      this.transloco.translate(`styleguide.overlays.lightbox.${key}`);

    this.lightboxItems.set([
      { src: portrait('rgb(0,98,140)', '1'), alt: translate('first') },
      { src: portrait('rgb(154,70,0)', '2'), alt: translate('second') },
      { src: portrait('rgb(0,109,48)', '3'), alt: '' },
    ]);
    this.lightboxIndex.set(0);
    this.lightboxOpen.set(true);
  }

  /** Closes the dialog and confirms in a toast, as a real delete would. */
  protected remove(): void {
    this.dialogOpen.set(false);
    this.toasts.show(this.transloco.translate('styleguide.overlays.dialog.removed'), {
      kind: 'success',
    });
  }
}
