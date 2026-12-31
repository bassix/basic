import { NgTemplateOutlet } from '@angular/common';
import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormField, type FormValueControl, form } from '@angular/forms/signals';
import { ContentPreviewApi, MediaAdminApi } from '@basic/api';
import {
  Alert,
  Button,
  ButtonGroup,
  Dialog,
  FormFieldWrapper,
  Input,
  RichText,
  Select,
  type SelectOption,
  ToastService,
} from '@basic/components';
import {
  type MediaAsset,
  mediaDocumentLink,
  mediaLabel,
  MediaPicker,
  mediaSelectionText,
} from '@basic/contexts/media';
import { MarkdownEditor } from '@basic/contexts/website/admin/legal';
import { AdminLanguage } from '@basic/features/admin-language';
import { type Locale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { adminMutation } from '../../../../../features/admin-layout/admin-save-recovery/admin-save-failure';

import {
  BODY_GALLERY_MAX,
  type BodyGallery,
  type BodyImageDraft,
  bodyGalleries,
  bodyGalleryBlock,
  bodyImageBlock,
  bodyImageDraft,
  insertBodyBlock,
  insertBodyText,
  replaceBodyGallery,
} from './body-blocks';

interface GalleryImageDraft extends BodyImageDraft {
  readonly title: string;
  readonly unavailable?: boolean;
  readonly trashed?: boolean;
  readonly darkUnavailable?: boolean;
  readonly darkTrashed?: boolean;
}

interface InsertionPoint {
  readonly source: string;
  readonly locale: Locale;
  readonly caret: number;
  readonly field: HTMLTextAreaElement | null;
  readonly gallery?: BodyGallery;
}

interface RenderedDraft {
  readonly source: string;
  readonly locale: Locale;
  readonly html: string;
}

/** The widths of the preview frame in pixels: phone, tablet and desktop. */
const PREVIEW_WIDTHS = [390, 1024, 1440] as const;

/** Shared source control: the existing picker owns media; Blog callers retain their private server preview. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.lang]': 'language.locale()' },
  imports: [
    Alert,
    Button,
    ButtonGroup,
    Dialog,
    FormField,
    FormFieldWrapper,
    Input,
    MarkdownEditor,
    MediaPicker,
    NgTemplateOutlet,
    RichText,
    Select,
    TranslocoPipe,
  ],
  selector: 'bx-blog-body-editor',
  styleUrl: './body-editor.scss',
  templateUrl: './body-editor.html',
})
export class BlogBodyEditor implements FormValueControl<string> {
  public readonly value = model('');
  public readonly rows = input(16);
  public readonly locale = input.required<Locale>();
  public readonly permissions = input.required<readonly string[]>();
  public readonly userId = input('');
  public readonly disabled = input(false);
  public readonly readonly = input(false);
  public readonly invalid = input(false);
  public readonly required = input(false);
  public readonly writePermission = input<'blog.write' | 'content.write'>('blog.write');
  /** Content authoring uses its enclosing page/content preview, without calling the Blog-only endpoint. */
  public readonly showPreview = input(true);
  /**
   * Offers "Link document" (issue 2598). Only an editor whose texts the library scans for such links asks for it: the
   * post editor and the text blocks. Elsewhere a typed link still works, but trashing the document would not warn.
   */
  public readonly documentLinks = input(false, { transform: booleanAttribute });
  public readonly touch = output<void>();

  private readonly api = inject(ContentPreviewApi);
  private readonly media = inject(MediaAdminApi);
  private readonly destroy = inject(DestroyRef);
  private readonly texts = inject(TranslocoService);
  private readonly toast = inject(ToastService);
  private readonly source = viewChild.required(MarkdownEditor);
  private success: number | undefined;
  private sourceField: HTMLTextAreaElement | null = null;
  private sourceLocale: Locale | null = null;
  private insertion: InsertionPoint | null = null;
  /** Where a document link goes: the caret, or the selection that becomes its text. */
  private linkPoint: (InsertionPoint & { readonly end: number }) | null = null;
  protected readonly linking = signal(false);
  private addingGallery = false;
  private caret: {
    readonly field: HTMLTextAreaElement | null;
    readonly position: number;
    readonly locale: Locale;
  } | null = null;

  protected readonly choosing = signal(false);
  protected readonly darkTarget = signal<number | 'image' | null>(null);
  private readonly darkNames = signal<Readonly<Record<string, string>>>({});
  protected readonly galleryMode = signal(false);
  protected readonly gallery = signal<readonly GalleryImageDraft[]>([]);
  protected readonly galleryMax = BODY_GALLERY_MAX;
  protected readonly galleries = computed(() => bodyGalleries(this.value()));
  protected readonly editingGallery = signal(false);
  protected readonly loadingGallery = signal(false);
  protected readonly pickerMax = computed(() =>
    this.options() ? BODY_GALLERY_MAX - this.gallery().length : BODY_GALLERY_MAX,
  );
  protected readonly language = inject(AdminLanguage);
  protected readonly options = signal(false);
  protected readonly rendering = signal(false);
  protected readonly error = signal('');
  protected readonly imageError = signal('');
  protected readonly rendered = signal<RenderedDraft | null>(null);
  /** The preview opens over the whole page with its own scroll area; the editor below does not scroll. */
  protected readonly previewOpen = signal(false);
  protected readonly previewWidths = PREVIEW_WIDTHS;
  protected readonly previewWidth = signal<(typeof PREVIEW_WIDTHS)[number]>(1440);
  protected readonly image = signal<BodyImageDraft>({
    id: '',
    alt: '',
    libraryAlt: '',
    caption: '',
    align: 'full',
    link: '',
  });
  protected readonly imageForm = form(this.image);
  protected readonly alignments = computed<readonly SelectOption[]>(() =>
    ['full', 'left', 'right'].map(value => ({
      value,
      label: this.texts.translate<string>(
        `admin.blog.bodyEditor.${value}`,
        {},
        this.language.locale(),
      ),
    })),
  );
  protected readonly canWrite = computed(() => this.permissions().includes(this.writePermission()));
  protected readonly writable = computed(
    () => !this.disabled() && !this.readonly() && this.canWrite(),
  );
  protected readonly canPreview = computed(
    () =>
      this.showPreview() &&
      this.writePermission() === 'blog.write' &&
      this.permissions().includes('blog.write'),
  );
  protected readonly canChoose = computed(
    () => this.writable() && this.permissions().includes('media.read'),
  );
  protected readonly preview = computed(() => {
    const result = this.rendered();
    return result !== null && result.source === this.value() && result.locale === this.locale()
      ? result
      : null;
  });

  constructor() {
    this.destroy.onDestroy(() => this.clearSuccess());
  }

  public focus(options?: FocusOptions): void {
    this.source().focus(options);
  }

  protected setSource(value: string): void {
    if (this.writable()) this.value.set(value);
  }

  /** Native focusout captures the caret before a mouse or keyboard move to the image toolbar. */
  protected rememberCaret(event: FocusEvent): void {
    const field = event.target as HTMLTextAreaElement | null;
    if (field?.tagName !== 'TEXTAREA') return;
    this.sourceField = field;
    this.sourceLocale = this.locale();
  }

  protected chooseImage(gallery = false): void {
    if (!this.canChoose()) return;
    this.clearSuccess();
    this.galleryMode.set(gallery);
    this.editingGallery.set(false);
    this.addingGallery = false;
    this.darkTarget.set(null);
    this.gallery.set([]);
    const field =
      this.sourceLocale === this.locale() && this.sourceField?.isConnected
        ? this.sourceField
        : null;
    this.insertion = {
      source: this.value(),
      locale: this.locale(),
      caret: field?.selectionStart ?? this.value().length,
      field,
    };
    this.error.set('');
    this.choosing.set(true);
  }

  /** A link to a document of the library, by its id: the selected words become the link text, else the title. */
  protected chooseDocument(): void {
    if (!this.canChoose() || !this.documentLinks()) return;
    this.clearSuccess();
    const field =
      this.sourceLocale === this.locale() && this.sourceField?.isConnected
        ? this.sourceField
        : null;
    const caret = field?.selectionStart ?? this.value().length;
    this.linkPoint = {
      source: this.value(),
      locale: this.locale(),
      caret,
      end: field?.selectionEnd ?? caret,
      field,
    };
    this.error.set('');
    this.linking.set(true);
  }

  protected selectedDocument(asset: MediaAsset): void {
    const point = this.linkPoint;
    this.linkPoint = null;
    if (
      !this.canChoose() ||
      !this.documentLinks() ||
      point === null ||
      asset.kind !== 'document' ||
      asset.status !== 'ready' ||
      asset.trashed === true
    )
      return;
    if (point.locale !== this.locale() || point.source !== this.value()) {
      this.error.set('admin.blog.bodyEditor.changed');
      return;
    }
    const words = point.source.slice(point.caret, point.end);
    const link = mediaDocumentLink(
      asset.id,
      words.trim() === ''
        ? mediaLabel(asset, point.locale, point.locale)
        : mediaSelectionText(words),
    );
    if (link === null) {
      this.error.set('admin.blog.bodyEditor.invalidImage');
      return;
    }
    const inserted = insertBodyText(point.source, point.caret, point.end, link);
    if (new TextEncoder().encode(inserted.source).length > 262144) {
      this.error.set('admin.blog.bodyEditor.tooLong');
      return;
    }
    this.value.set(inserted.source);
    this.touch.emit();
    this.caret = { field: point.field, position: inserted.caret, locale: point.locale };
    this.success = this.toast.show(
      this.texts.translate<string>('admin.blog.bodyEditor.documentLinked'),
      { kind: 'success', snackbar: true },
    );
    this.restoreCaret();
  }

  protected selectedImage(asset: MediaAsset): void {
    const target = this.darkTarget();
    if (target !== null) {
      if (
        !this.canChoose() ||
        this.insertion === null ||
        asset.kind !== 'image' ||
        asset.status !== 'ready' ||
        asset.trashed === true
      )
        return;
      if (target === 'image') this.image.update(draft => ({ ...draft, darkId: asset.id }));
      else
        this.gallery.update(items =>
          items.map((item, index) =>
            index === target
              ? { ...item, darkId: asset.id, darkUnavailable: false, darkTrashed: false }
              : item,
          ),
        );
      this.darkNames.update(names => ({
        ...names,
        [asset.id]: bodyImageDraft(asset, this.locale()).label ?? '',
      }));
      this.darkTarget.set(null);
      return;
    }
    if (
      !this.canChoose() ||
      this.galleryMode() ||
      this.insertion === null ||
      asset.kind !== 'image' ||
      asset.status !== 'ready'
    )
      return;
    this.image.set(bodyImageDraft(asset, this.insertion.locale));
    this.imageForm().reset();
    this.imageError.set('');
    this.options.set(true);
  }

  protected selectedImages(assets: readonly MediaAsset[]): void {
    const point = this.insertion;
    if (
      !this.canChoose() ||
      !this.galleryMode() ||
      point === null ||
      assets.length === 0 ||
      assets.length + (this.addingGallery ? this.gallery().length : 0) > BODY_GALLERY_MAX ||
      assets.some(asset => asset.kind !== 'image' || asset.status !== 'ready')
    )
      return;
    const added = assets.map(asset => ({
      ...bodyImageDraft(asset, point.locale),
      title: asset.title[point.locale] ?? asset.title[this.language.locale()] ?? '',
    }));
    this.gallery.set(this.addingGallery ? [...this.gallery(), ...added] : added);
    this.imageError.set('');
    this.options.set(true);
  }

  protected addGalleryImages(): void {
    if (!this.canChoose() || this.gallery().length >= BODY_GALLERY_MAX) return;
    this.addingGallery = true;
    this.darkTarget.set(null);
    this.choosing.set(true);
  }

  protected moveGallery(index: number, direction: -1 | 1): void {
    const target = index + direction;
    if (!this.canChoose() || target < 0 || target >= this.gallery().length) return;
    const items = [...this.gallery()];
    const selected = items.splice(index, 1)[0];
    if (selected === undefined) return;
    items.splice(target, 0, selected);
    this.gallery.set(items);
  }

  protected removeGallery(index: number): void {
    if (this.canChoose())
      this.gallery.update(items => items.filter((_, position) => position !== index));
  }

  protected async editGallery(block: BodyGallery): Promise<void> {
    if (!this.canChoose() || this.loadingGallery()) return;
    this.clearSuccess();
    this.galleryMode.set(true);
    this.editingGallery.set(true);
    this.addingGallery = false;
    this.darkTarget.set(null);
    const point: InsertionPoint = {
      source: this.value(),
      locale: this.locale(),
      caret: block.start,
      field: this.sourceField,
      gallery: block,
    };
    this.insertion = point;
    this.imageError.set('');
    this.gallery.set([]);
    this.options.set(true);
    this.loadingGallery.set(true);
    try {
      const assets = await Promise.all(
        [
          ...new Set(
            block.items.flatMap(item => (item.darkId ? [item.id, item.darkId] : [item.id])),
          ),
        ].map(async id => {
          try {
            return await firstValueFrom(this.media.get(id).pipe(takeUntilDestroyed(this.destroy)));
          } catch {
            return null;
          }
        }),
      );
      if (this.destroy.destroyed || this.insertion !== point) return;
      this.gallery.set(
        block.items.map(item => {
          const asset = assets.find(asset => asset?.id.toLowerCase() === item.id.toLowerCase());
          const dark = assets.find(asset => asset?.id.toLowerCase() === item.darkId?.toLowerCase());
          if (dark)
            this.darkNames.update(names => ({
              ...names,
              [dark.id]: bodyImageDraft(dark, point.locale).label ?? '',
            }));
          const fallback = asset ? bodyImageDraft(asset, point.locale) : null;
          const libraryAlt = asset?.alt[point.locale] ?? '';
          return {
            ...item,
            libraryAlt,
            alt: item.keepAlt ? item.alt : (fallback?.alt ?? item.alt),
            keepAlt: item.keepAlt === true || fallback?.keepAlt === true,
            title: asset?.title[point.locale] ?? '',
            unavailable:
              asset === null ||
              asset === undefined ||
              asset.trashed === true ||
              asset.status !== 'ready',
            trashed: asset?.trashed === true,
            darkUnavailable:
              item.darkId !== undefined &&
              (!dark || dark.trashed === true || dark.status !== 'ready'),
            darkTrashed: dark?.trashed === true,
          };
        }),
      );
    } finally {
      if (!this.destroy.destroyed) this.loadingGallery.set(false);
    }
  }

  protected updateGallery(index: number, field: 'alt' | 'caption' | 'link', value: string): void {
    this.gallery.update(items =>
      items.map((item, position) => (position === index ? { ...item, [field]: value } : item)),
    );
  }

  protected chooseDark(index: number | null): void {
    if (!this.canChoose()) return;
    this.darkTarget.set(index ?? 'image');
    this.choosing.set(true);
  }

  protected removeDark(index: number | null): void {
    if (!this.canChoose()) return;
    const withoutDark = ({ darkId: _darkId, ...draft }: BodyImageDraft): BodyImageDraft => draft;
    if (index === null) this.image.update(withoutDark);
    else
      this.gallery.update(items =>
        items.map((item, position) => {
          if (position !== index) return item;
          const {
            darkId: _darkId,
            darkUnavailable: _unavailable,
            darkTrashed: _trashed,
            ...draft
          } = item;
          return draft;
        }),
      );
  }

  protected darkName(draft: BodyImageDraft): string {
    if (draft.darkId === undefined) return '';
    const label = this.darkNames()[draft.darkId];
    return label?.trim() ? label : draft.darkId.slice(0, 8);
  }

  protected alignment(align: string): void {
    if (align === 'full' || align === 'left' || align === 'right')
      this.image.update(value => ({ ...value, align }));
  }

  protected insert(): void {
    const point = this.insertion;
    if (!this.canChoose() || point === null || this.loadingGallery()) return;
    this.clearSuccess();
    if (point.locale !== this.locale() || point.source !== this.value()) {
      this.imageError.set('admin.blog.bodyEditor.changed');
      return;
    }
    if (
      this.galleryMode() &&
      this.gallery().some(item => item.trashed === true || item.darkTrashed === true)
    ) {
      this.imageError.set('media.trash.reference');
      return;
    }
    const block = this.galleryMode()
      ? bodyGalleryBlock(this.gallery())
      : bodyImageBlock(this.image());
    if (block === null) {
      this.imageError.set('admin.blog.bodyEditor.invalidImage');
      return;
    }
    const inserted =
      point.gallery === undefined
        ? insertBodyBlock(point.source, point.caret, block)
        : replaceBodyGallery(point.source, point.gallery, block);
    if (new TextEncoder().encode(inserted.source).length > 262144) {
      this.imageError.set('admin.blog.bodyEditor.tooLong');
      return;
    }
    this.value.set(inserted.source);
    this.touch.emit();
    this.caret = { field: point.field, position: inserted.caret, locale: point.locale };
    this.options.set(false);
    this.insertion = null;
    this.success = this.toast.show(
      this.texts.translate<string>(
        this.galleryMode()
          ? this.editingGallery()
            ? 'admin.blog.bodyEditor.galleryUpdated'
            : 'admin.blog.bodyEditor.galleryInserted'
          : 'admin.blog.bodyEditor.inserted',
      ),
      {
        kind: 'success',
        snackbar: true,
      },
    );
  }

  protected restoreCaret(): void {
    const caret = this.caret;
    this.caret = null;
    if (this.destroy.destroyed || caret?.locale !== this.locale() || !caret.field?.isConnected)
      return;
    caret.field.focus();
    caret.field.setSelectionRange(caret.position, caret.position);
  }

  protected async render(): Promise<void> {
    if (!this.canPreview() || !this.writable() || this.rendering()) return;
    const source = this.value();
    const locale = this.locale();
    this.clearSuccess();
    this.error.set('');
    this.rendered.set(null);
    if (new TextEncoder().encode(source).length > 262144) {
      this.error.set('admin.blog.bodyEditor.tooLong');
      return;
    }
    this.rendering.set(true);
    try {
      const result = await firstValueFrom(
        adminMutation(this.api.render(locale, source), 'outcome').pipe(
          takeUntilDestroyed(this.destroy),
        ),
      );
      this.rendered.set({ source, locale, html: result.bodyHtml });
      this.previewOpen.set(this.value() === source && this.locale() === locale);
    } catch {
      if (!this.destroy.destroyed) this.error.set('admin.blog.bodyEditor.previewError');
    } finally {
      this.rendering.set(false);
    }
  }

  private clearSuccess(): void {
    if (this.success === undefined) return;
    this.toast.dismiss(this.success);
    this.success = undefined;
  }
}
