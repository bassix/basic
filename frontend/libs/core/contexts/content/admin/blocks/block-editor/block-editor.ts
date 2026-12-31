import { NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  Injector,
  inject,
  input,
  linkedSignal,
  model,
  output,
  signal,
  viewChildren,
} from '@angular/core';
import { rxResource, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  type BlockFieldSchema,
  type BlockTypeSchema,
  ContentPreviewApi,
  type EditorPageChoice,
  EditorPagesApi,
  MediaAdminApi,
  type PageBlock,
  type PreviewBlock,
} from '@basic/api';
import {
  Alert,
  Badge,
  BlockPreviewFrame,
  BlockPreviewTexts,
  BlockRegistry,
  Blocks,
  Button,
  ButtonGroup,
  blockTypeDescription,
  blockTypeLabel,
  blockWide,
  Checkbox,
  Dialog,
  FormFieldWrapper,
  Input,
  Pagination,
  PREVIEW_WIDTHS,
  type PreviewWidth,
  SearchField,
  Select,
  Textarea,
  UniqueId,
} from '@basic/components';
import { VisibilityPeriod, visibilityBoundary } from '@basic/contexts/content/publication';
import { type MediaAsset, MediaPicker, mediaLabel } from '@basic/contexts/media';
import { DEFAULT_LOCALE, LANGUAGE_NAMES, type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { catchError, firstValueFrom, forkJoin, map, of } from 'rxjs';

import { adminMutation } from '../../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { documentAddress, documentLinks } from '../../document-link';
import { BlogBodyEditor } from '../body-editor/body-editor';

import {
  addBlock,
  addItem,
  type BlockErrors,
  blockPayload,
  errorKey,
  LIST_ERROR,
  MAX_BLOCKS,
  moveBlock,
  readItems,
  readText,
  removeBlock,
  removeItem,
  setOmitted,
  validEmbed,
  validLink,
  writeItem,
  writeValue,
} from './block-editor-data';

/** The place of one input in the form: a field of a block, or a field of one record of its `items` field. */
interface Place {
  readonly index: number;
  readonly field: BlockFieldSchema;
  readonly at: number | null;
  readonly leaf: BlockFieldSchema;
}
export interface PageChoice {
  readonly value: string;
  readonly label: string;
}

/**
 * The block list of a page (R-32-53): add from the catalog, remove, reorder with buttons and edit the values of the
 * selected language. The form of every block is generated from the field kinds of the catalog (R-32-03); this
 * component knows no block type. Structure and shared values belong to every language, translated values to
 * the language shown, `omittedIn` hides a block in single languages without hiding it here.
 * In content mode, page fields share a searched, paged catalogue and resolve only their stored selections;
 * legacy editors retain the supplied static options. Search and pagination use the ContentPicker pattern.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Alert,
    VisibilityPeriod,
    Badge,
    BlockPreviewFrame,
    BlockPreviewTexts,
    Blocks,
    BlogBodyEditor,
    Button,
    ButtonGroup,
    Checkbox,
    Dialog,
    FormFieldWrapper,
    Input,
    MediaPicker,
    NgTemplateOutlet,
    Pagination,
    SearchField,
    Select,
    Textarea,
    TranslocoPipe,
  ],
  selector: 'bx-block-editor',
  styleUrl: './block-editor.scss',
  templateUrl: './block-editor.html',
})
export class BlockEditor {
  public readonly showHint = input(true);
  public readonly contentMode = input(false);
  public readonly showPreview = input(true);
  public readonly headingLevel = input<2 | 3 | 4>(3);
  protected readonly uid = inject(UniqueId).next('block-editor');
  public readonly periodEdited = output<void>();
  private readonly periods = viewChildren(VisibilityPeriod);
  public validatePeriods(): boolean {
    return this.periods().every(period => period.validate());
  }
  protected period(
    index: number,
    side: 'visibleFrom' | 'visibleUntil',
    value: string | null,
  ): void {
    if (this.disabled()) return;
    this.blocks.update(blocks =>
      blocks.map((block, at) => (at === index ? { ...block, [side]: value } : block)),
    );
  }
  protected periodState(block: PageBlock): 'scheduled' | 'expired' | null {
    const boundary = visibilityBoundary(block.visibleFrom ?? null, block.visibleUntil ?? null);
    return boundary?.key === 'ended'
      ? 'expired'
      : boundary?.key === 'from' && Date.parse(boundary.time) > Date.now()
        ? 'scheduled'
        : null;
  }
  public readonly blocks = model.required<readonly PageBlock[]>();
  public readonly types = input.required<readonly BlockTypeSchema[]>();
  public readonly locale = input.required<Locale>();
  public readonly disabled = input(false);
  public readonly errors = input<BlockErrors>({});
  public readonly pages = input<readonly PageChoice[]>([]);
  public readonly permissions = input<readonly string[]>([]);
  public readonly userId = input('');
  public readonly newId = input<() => string>(() => crypto.randomUUID());

  private readonly text = inject(TranslocoService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly registry = inject(BlockRegistry);
  private readonly previewApi = inject(ContentPreviewApi);
  private readonly mediaApi = inject(MediaAdminApi);
  private readonly destroy = inject(DestroyRef);
  protected readonly previewOpen = signal(false);
  protected readonly previewWidths = PREVIEW_WIDTHS;
  protected readonly previewWidth = signal<PreviewWidth>(1440);
  protected readonly previewing = signal(false);
  protected readonly previewFailed = signal(false);
  /** The blocks as the public site renders them in the language shown; `null` until a preview was built. */
  protected readonly previewBlocks = signal<readonly PreviewBlock[] | null>(null);
  /** With a wide block the preview shows the columns of the page, as the website does. */
  protected readonly previewWide = computed(() => this.previewBlocks()?.some(blockWide) ?? false);
  protected readonly canPreview = computed(
    () =>
      this.showPreview() &&
      this.permissions().includes('blog.write') &&
      !this.disabled() &&
      this.blocks().some(block => block.unavailable !== true),
  );
  protected readonly adding = signal('');
  protected readonly picking = signal<Place | null>(null);
  /** The document field whose last choice has no key to store; a save locks the editor and takes that away. */
  private readonly keyless = linkedSignal<boolean, string>({
    source: this.disabled,
    computation: (locked, previous) => (locked ? '' : (previous?.value ?? '')),
  });
  protected readonly picker = signal(false);
  protected readonly names = signal<Readonly<Record<string, string>>>({});
  protected readonly status = signal('');
  protected readonly languages = SUPPORTED_LOCALES.map(code => ({
    code,
    name: LANGUAGE_NAMES[code],
  }));
  protected readonly canMedia = computed(() => this.permissions().includes('media.read'));
  protected readonly full = computed(() => this.blocks().length >= MAX_BLOCKS);
  protected readonly typeOptions = computed(() =>
    this.types().map(type => ({ value: type.name, label: this.typeLabel(type.name) })),
  );
  protected readonly typeDescription = computed(() =>
    blockTypeDescription(this.adding() || (this.types()[0]?.name ?? ''), this.registry, this.text),
  );
  /** The refusal of the list as a whole, by its code: nothing to save, too large, too many, or not a page. */
  protected readonly listError = computed(() => {
    const code = this.errors()[LIST_ERROR];
    if (code === undefined) return undefined;
    const key = {
      required: 'listRequired',
      too_long: 'listTooLong',
      too_many: 'listTooMany',
      page_only: 'listPageOnly',
    }[code as 'required'];
    return this.text.translate<string>(`admin.blocks.${key ?? 'listInvalid'}`);
  });
  protected readonly pageOptions = computed(() => [
    { value: '', label: this.text.translate<string>('admin.blocks.noPage') },
    ...this.pages(),
  ]);
  protected readonly rows = computed(() =>
    this.blocks().map(block => ({
      block,
      schema:
        block.unavailable === true
          ? undefined
          : this.types().find(type => type.name === block.type),
    })),
  );

  private places(kind: 'page' | 'link'): Place[] {
    return this.rows().flatMap((row, index) =>
      (row.schema?.fields ?? []).flatMap(field =>
        field.kind === kind
          ? [this.place(index, field)]
          : field.kind === 'items'
            ? this.items(index, field).flatMap((_, at) =>
                (field.items ?? [])
                  .filter(leaf => leaf.kind === kind)
                  .map(leaf => this.place(index, field, at, leaf)),
              )
            : [],
      ),
    );
  }
  private readonly pageFields = computed(() => this.places('page'));
  protected readonly documents = documentLinks(
    () =>
      this.places('link')
        .filter(place => !place.leaf.external)
        .map(place => this.value(place)),
    this.canMedia,
    this.locale,
  );
  private readonly remotePages = computed(() => this.contentMode() && this.pageFields().length > 0);
  protected readonly pageSearch = linkedSignal(() => {
    this.remotePages();
    return '';
  });
  protected readonly pageQuery = linkedSignal(() => {
    this.remotePages();
    return { search: '', page: 1 };
  });
  protected readonly pageChoices = rxResource({
    params: () => (this.remotePages() ? this.pageQuery() : undefined),
    stream: ({ params }) => this.injector.get(EditorPagesApi).choices(params.search, params.page),
  });
  private readonly selectedPageIds = computed(() =>
    this.remotePages()
      ? [
          ...new Set(
            this.pageFields()
              .map(place => this.value(place))
              .filter(Boolean),
          ),
        ]
          .sort()
          .join(',')
      : '',
  );
  protected readonly selectedPages = rxResource({
    params: () => this.selectedPageIds() || undefined,
    stream: ({ params }) => {
      const ids = params.split(',');
      const api = this.injector.get(EditorPagesApi);
      return forkJoin(
        Array.from({ length: Math.ceil(ids.length / 20) }, (_, index) =>
          api.selectedChoices(ids.slice(index * 20, (index + 1) * 20)),
        ),
      ).pipe(map(results => results.flatMap(result => result.items)));
    },
  });
  // Retain only selected records while another catalogue page is loading: a stored label never becomes empty.
  private readonly selectedPageCache = signal<ReadonlyMap<string, EditorPageChoice>>(new Map());
  private readonly rememberSelectedPages = effect(() => {
    const ids = new Set(this.selectedPageIds().split(',').filter(Boolean));
    const known = [
      ...(this.pageChoices.hasValue() ? this.pageChoices.value().items : []),
      ...(this.selectedPages.hasValue() ? this.selectedPages.value() : []),
    ];
    this.selectedPageCache.update(
      previous =>
        new Map([
          ...[...previous].filter(([id]) => ids.has(id)),
          ...known.filter(row => ids.has(row.id)).map(row => [row.id, row] as const),
        ]),
    );
  });
  protected readonly remotePageOptions = computed(() => {
    const options = new Map(
      [...this.selectedPageCache()].map(([id, row]) => [id, this.pageChoice(row)]),
    );
    for (const row of this.selectedPages.hasValue() ? this.selectedPages.value() : [])
      options.set(row.id, this.pageChoice(row));
    for (const row of this.pageChoices.hasValue() ? this.pageChoices.value().items : [])
      options.set(row.id, this.pageChoice(row));
    for (const id of this.selectedPageIds().split(',').filter(Boolean)) {
      if (!options.has(id))
        options.set(id, {
          value: id,
          label: this.text.translate<string>(
            this.selectedPages.isLoading() ? 'spinner.loading' : 'admin.pages.pathUnavailable',
          ),
        });
    }
    return [
      { value: '', label: this.text.translate<string>('admin.blocks.noPage') },
      ...options.values(),
    ];
  });
  private pageChoice(row: EditorPageChoice): PageChoice {
    const locale = this.locale();
    const label =
      [row.labels[locale], row.labels[DEFAULT_LOCALE], ...Object.values(row.labels)].find(label =>
        label?.trim(),
      ) ?? this.text.translate<string>('admin.pages.pathUnavailable');
    const path = row.paths[locale] ?? row.paths[DEFAULT_LOCALE];
    return { value: row.id, label: path ? `${label} · ${path}` : label };
  }
  protected searchPages(value: string): void {
    if (this.disabled()) return;
    this.pageQuery.set({ search: value.trim().slice(0, 120), page: 1 });
  }
  protected pageChanged(page: number): void {
    if (
      this.disabled() ||
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !this.pageChoices.hasValue() ||
      page > this.pageChoices.value().pages
    )
      return;
    this.pageQuery.update(query => ({ ...query, page }));
  }
  protected retryPages(): void {
    this.pageChoices.reload();
    this.selectedPages.reload();
  }

  private readonly mediaIds = computed(() => {
    if (!this.canMedia()) return undefined;
    const ids = new Set<string>();
    this.rows().forEach((row, index) => {
      for (const field of row.schema?.fields ?? []) {
        if (field.kind === 'media') {
          const id = this.value(this.place(index, field));
          if (id) ids.add(id);
        } else if (field.kind === 'items') {
          this.items(index, field).forEach((_, at) => {
            for (const leaf of field.items ?? []) {
              if (leaf.kind !== 'media') continue;
              const id = this.value(this.place(index, field, at, leaf));
              if (id) ids.add(id);
            }
          });
        }
      }
    });
    return ids.size ? [...ids].sort().join(',') : undefined;
  });
  protected readonly mediaReferences = rxResource({
    params: this.mediaIds,
    stream: ({ params }) =>
      forkJoin(
        params.split(',').map(id =>
          this.mediaApi.get(id).pipe(
            map(asset => ({ id, asset })),
            catchError(() => of({ id, asset: null })),
          ),
        ),
      ),
  });
  protected mediaNotice(id: string): string | null {
    const row = this.mediaReferences.hasValue()
      ? this.mediaReferences.value().find(row => row.id === id)
      : undefined;
    return row?.asset?.trashed
      ? 'media.trash.reference'
      : row?.asset === null
        ? 'media.error.load'
        : null;
  }

  /** The server builds the preview from the unsaved blocks, so it shows what a save and a publish would. */
  protected async preview(): Promise<void> {
    if (!this.canPreview() || this.previewing()) return;
    const locale = this.locale();
    this.previewFailed.set(false);
    this.previewing.set(true);
    try {
      const result = await firstValueFrom(
        adminMutation(
          this.previewApi.renderBlocks(
            locale,
            blockPayload(this.blocks().filter(block => block.unavailable !== true)),
          ),
          'outcome',
        ).pipe(takeUntilDestroyed(this.destroy)),
      );
      this.previewBlocks.set(result.blocks);
      this.previewOpen.set(true);
    } catch {
      if (!this.destroy.destroyed) this.previewFailed.set(true);
    } finally {
      this.previewing.set(false);
    }
  }
  protected add(): void {
    const type = this.types().find(item => item.name === (this.adding() || this.types()[0]?.name));
    if (type === undefined || this.disabled()) return;
    this.blocks.set(addBlock(this.blocks(), type, this.newId()()));
    this.say('admin.blocks.added', {
      type: this.typeLabel(type.name),
      position: this.blocks().length,
    });
  }
  protected remove(index: number): void {
    if (this.disabled()) return;
    const type = this.blocks()[index]?.type ?? '';
    this.blocks.set(removeBlock(this.blocks(), index));
    this.say('admin.blocks.removed', { type: this.typeLabel(type) });
  }
  protected move(index: number, delta: -1 | 1): void {
    if (this.disabled()) return;
    const next = moveBlock(this.blocks(), index, delta);
    if (next === this.blocks()) return;
    this.blocks.set(next);
    this.say('admin.blocks.moved', {
      type: this.typeLabel(this.blocks()[index + delta]?.type ?? ''),
      position: index + delta + 1,
      count: next.length,
    });
  }
  protected omitted(block: PageBlock, locale: Locale): boolean {
    return block.omittedIn.includes(locale);
  }
  protected omit(index: number, locale: Locale, omitted: boolean): void {
    if (this.disabled()) return;
    this.blocks.set(setOmitted(this.blocks(), index, locale, omitted));
  }

  protected place(
    index: number,
    field: BlockFieldSchema,
    at: number | null = null,
    leaf: BlockFieldSchema = field,
  ): Place {
    return { index, field, at, leaf };
  }
  protected value(place: Place): string {
    const block = this.blocks()[place.index];
    if (block === undefined) return '';
    if (place.at === null) return readText(block, place.field, this.locale());
    return readItems(block, place.field, this.locale())[place.at]?.[place.leaf.name] ?? '';
  }
  protected set(place: Place, value: string): void {
    if (this.disabled()) return;
    this.blocks.set(
      place.at === null
        ? writeValue(this.blocks(), place.index, place.field, this.locale(), value)
        : writeItem(
            this.blocks(),
            place.index,
            place.field,
            this.locale(),
            place.at,
            place.leaf.name,
            value,
          ),
    );
  }
  protected items(index: number, field: BlockFieldSchema): readonly unknown[] {
    const block = this.blocks()[index];
    return block === undefined ? [] : readItems(block, field, this.locale());
  }
  protected addRecord(index: number, field: BlockFieldSchema): void {
    if (this.disabled()) return;
    this.blocks.set(addItem(this.blocks(), index, field, this.locale()));
  }
  protected removeRecord(index: number, field: BlockFieldSchema, at: number): void {
    if (this.disabled()) return;
    this.blocks.set(removeItem(this.blocks(), index, field, this.locale(), at));
  }
  /** The message under a field: the choice just made, the refusal of the server, or the link rule while typing. */
  protected error(place: Place): string | undefined {
    const code =
      (this.withoutKey(place) ? 'document_without_key' : undefined) ??
      this.errors()[this.placeKey(place, place.index)] ??
      (place.leaf.kind === 'link' && !validLink(this.value(place), place.leaf.external)
        ? 'invalid_link'
        : place.leaf.kind === 'embed' && !validEmbed(this.value(place))
          ? 'invalid_embed'
          : undefined);
    if (code === undefined) return undefined;
    if (code === 'document_not_public' && place.leaf.kind === 'link')
      return this.documents.refusal(this.value(place));
    if (code === 'invalid_media' && place.leaf.kind === 'document')
      return this.text.translate<string>('admin.blocks.error.invalid_document');
    return this.label(
      `admin.blocks.error.${code === 'invalid_link' && place.leaf.external ? 'invalid_external_link' : code}`,
      this.text.translate<string>('admin.blocks.error.invalid'),
    );
  }
  /** The refusal of a whole `items` field, for example too few images in a gallery. */
  protected listProblem(index: number, field: BlockFieldSchema): string | undefined {
    const code = this.errors()[errorKey(index, field, this.locale())];
    return code === undefined
      ? undefined
      : this.label(
          `admin.blocks.error.${code}`,
          this.text.translate<string>('admin.blocks.error.invalid'),
        );
  }
  protected withoutKey(place: Place): boolean {
    return this.keyless() === this.placeKey(place);
  }
  /** The name of a field in the refusals of the server; without a position it stays with its block. */
  private placeKey(place: Place, index?: number): string {
    const item = place.at === null ? undefined : { at: place.at, name: place.leaf.name };
    const key = errorKey(index ?? 0, place.field, this.locale(), item);
    return index === undefined ? `${this.blocks()[place.index]?.id ?? ''}.${key}` : key;
  }
  protected choose(place: Place): void {
    if (this.disabled()) return;
    this.keyless.set('');
    this.picking.set(place);
    this.picker.set(true);
  }
  protected picked(asset: MediaAsset): void {
    if (this.disabled()) return;
    const place = this.picking();
    const kind = place?.leaf.kind;
    if (place === null || asset.status !== 'ready') return;
    if (kind === 'link' && !place.leaf.external && this.canMedia() && this.picker()) {
      const address = documentAddress(asset);
      if (address) {
        this.set(place, address);
        this.documents.selected(asset);
      }
    } else if (kind === 'media' && asset.kind === 'image') {
      this.names.update(names => ({
        ...names,
        [asset.id]: asset.filename ?? asset.id.slice(0, 8),
      }));
      this.set(place, asset.id);
      const fields =
        place.at === null ? this.rows()[place.index]?.schema?.fields : place.field.items;
      const alt = fields?.find(field => field.name === 'alt' && field.kind === 'plain');
      if (alt && place.leaf.name !== 'darkMedia') {
        const target: Place = { ...place, field: place.at === null ? alt : place.field, leaf: alt };
        // The alt text of the library, when it has one: a title or the words of a file name are not copied.
        const libraryAlt = asset.alt[this.locale()] ?? '';
        if (!this.value(target).trim() && libraryAlt.trim()) {
          this.set(
            target,
            Array.from(libraryAlt)
              .slice(0, alt.max ?? 500)
              .join(''),
          );
        }
      }
    } else if (kind === 'document' && asset.kind === 'document') {
      if (asset.key !== null) return this.set(place, asset.key);
      this.keyless.set(this.placeKey(place));
      // The bar with the save button could cover the sentence below the field.
      afterNextRender(
        () => this.host.querySelector('.without-key')?.scrollIntoView?.({ block: 'center' }),
        { injector: this.injector },
      );
    }
  }
  protected mediaName(id: string, kind: string): string {
    const asset = this.mediaReferences.hasValue()
      ? this.mediaReferences.value().find(row => row.id === id)?.asset
      : null;
    if (kind === 'document') return id;
    return (
      [
        asset?.title[this.locale()],
        asset?.filename,
        this.names()[id],
        asset ? mediaLabel(asset, this.locale()) : undefined,
      ].find(value => value?.trim()) ?? id.slice(0, 8)
    );
  }

  protected typeLabel(name: string): string {
    return blockTypeLabel(name, this.registry, this.text);
  }
  protected fieldLabel(field: BlockFieldSchema): string {
    return this.label(`admin.blocks.field.${field.name}`, field.name);
  }
  /** A field may name its own options (`admin.blocks.fieldOption.<field>.<value>`), else the shared names apply. */
  protected optionLabel(field: string, value: string): string {
    return this.label(
      `admin.blocks.fieldOption.${field}.${value}`,
      this.label(`admin.blocks.option.${value}`, value),
    );
  }
  protected options(field: BlockFieldSchema): readonly PageChoice[] {
    return (field.options ?? []).map(value => ({
      value,
      label: this.optionLabel(field.name, value),
    }));
  }
  protected hint(field: BlockFieldSchema): string | undefined {
    if (field.kind === 'embed') return this.text.translate<string>('admin.blocks.hints.embed');
    if (field.kind === 'link') {
      if (field.external) return this.text.translate<string>('admin.blocks.hints.externalLink');
      const hint = this.text.translate<string>('admin.blocks.hints.link');
      return this.canMedia() ? `${hint} ${this.text.translate<string>('media.linkHelp')}` : hint;
    }
    if (field.kind === 'choice' && field.name === 'width')
      return this.text.translate<string>('admin.blocks.hints.width');
    return field.max === undefined || field.kind === 'items' || field.kind === 'choice'
      ? undefined
      : this.text.translate<string>('admin.blocks.hints.max', { max: field.max });
  }
  /** A translated label when the catalogue has the key (a build-out brings its own), otherwise the plain name. */
  private label(key: string, fallback: string): string {
    const catalogue = this.text.getTranslation(this.text.getActiveLang());
    return typeof catalogue[key] === 'string' ? this.text.translate<string>(key) : fallback;
  }
  private say(key: string, params: Record<string, unknown>): void {
    const message = this.text.translate<string>(key, params);
    this.status.set(message);
  }
}
