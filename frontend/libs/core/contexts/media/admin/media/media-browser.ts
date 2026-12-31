import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  afterRenderEffect,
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
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { rxResource, takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import {
  MatSnackBar,
  MatSnackBarModule,
  type MatSnackBarRef,
  type TextOnlySnackBar,
} from '@angular/material/snack-bar';
import {
  DEFAULT_MEDIA_PAGE_SIZE,
  MEDIA_BULK_LIMIT,
  MEDIA_PAGE_SIZES,
  MediaAdminApi,
  type MediaAsset,
  type MediaBulkAction,
  type MediaBulkCode,
  type MediaBulkEntry,
  type MediaBulkItemsResult,
  type MediaKind,
  type MediaPage,
  type MediaQuery,
  type MediaUsages,
  SiteApi,
  toApiError,
} from '@basic/api';
import {
  ActionBar,
  Alert,
  Badge,
  Button,
  Dialog,
  Drawer,
  EmptyState,
  ErrorState,
  FormFieldWrapper,
  Icon,
  MenuButton,
  Pagination,
  type PaginationChange,
  SearchField,
  Select,
  Skeleton,
  UniqueId,
} from '@basic/components';
import { AdminListResultPipe } from '@basic/features/admin-layout/admin-list-result.pipe';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { catchError, debounceTime, firstValueFrom, map, type Observable, of, timer } from 'rxjs';

import {
  MEDIA_LIST_PROFILE,
  resolveAdminListState,
} from '../../../../features/admin-layout/admin-list-state';
import { adminMutation } from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { PersonWatch } from '../../../../features/admin-layout/late-focus';
import { ListRows, type ListSource } from '../../../../features/admin-layout/list-rows/list-rows';
import {
  type ActiveFilter,
  ActiveFilters,
} from '../../../../features/admin-layout/list-toolbar/active-filters/active-filters';
import {
  choiceChip,
  searchChip,
} from '../../../../features/admin-layout/list-toolbar/active-filters/filter-chips';
import { ListFilters } from '../../../../features/admin-layout/list-toolbar/list-filters/list-filters';
import { ListSelectAll } from '../../../../features/admin-layout/list-toolbar/list-select-all/list-select-all';
import {
  type ListAction,
  ListToolbar,
  REMOVES,
} from '../../../../features/admin-layout/list-toolbar/list-toolbar';

import {
  MEDIA_FOLDER_ACTIONS,
  MEDIA_STATE_TONES,
  mediaError,
  mediaFileKind,
  mediaKindText,
  mediaLabel,
  mediaSourceSet,
  mediaThumbnail,
  mediaTypeLabel,
  retryOnceAfterUnavailable,
  mediaPublicTitle,
} from './media-data';
import { MediaDetail } from './media-detail';
import { MediaDocumentTile } from './media-document-tile';
import { MediaFolders } from './media-folders';
import { MediaNavigator } from './media-navigator';
import { MediaPreferences, type MediaView, mediaPageSize } from './media-preferences';
import { MediaUpload } from './media-upload';
import type { UploadItem } from './media-upload-queue';
import { MediaUploadQueue } from './media-upload-queue';
import { MediaViewer, type MediaViewerContext } from './media-viewer';

/**
 * Feedback appears at the top: the bottom edge belongs to the picker footer (selected count, limit guidance, Cancel and
 * Confirm), which a bottom snackbar covered at 390 and 1440 px (issue 841). Horizontally it is centred, like the save
 * snackbar (issue 969).
 */
const FEEDBACK_POSITION = 'top' as const;
/** Pause before files that met a busy store are sent again (milliseconds). */
const BUSY_PAUSE = 1000;

type Shown = MediaPage & { query: MediaQuery; revision: number; account: string };
/** What the bulk bar offers; `matching` widens the selection to everything the search finds. */
type SelectionAction = 'matching' | 'release' | 'move' | 'name' | 'restore' | 'remove';
type ReleaseFilter = 'all' | 'released' | 'unreleased';
/** A tile of the gallery: a library image, or a placeholder while an upload is not ready (item is null). */
interface GalleryRow {
  readonly key: string;
  readonly item: MediaAsset | null;
  /** What the tile shows. A placeholder has the content of the coming tile out of sight, and thus its height. */
  readonly tile: MediaAsset;
  /** Position among the selectable images, for range selection. */
  readonly index: number;
}
export interface BulkOutcome {
  readonly action: MediaBulkAction;
  readonly summary: MediaBulkItemsResult['summary'];
  readonly failures: readonly { readonly item: MediaAsset; readonly code: MediaBulkCode }[];
}

function sameQuery(left: MediaQuery | undefined, right: MediaQuery): boolean {
  return (
    left !== undefined &&
    left.q === right.q &&
    left.page === right.page &&
    left.scope === right.scope &&
    left.folder === right.folder &&
    left.sort === right.sort &&
    left.order === right.order &&
    left.limit === right.limit &&
    left.released === right.released &&
    left.kind === right.kind &&
    (left.trashed === true) === (right.trashed === true)
  );
}

@Component({
  host: { '[attr.data-choosing]': "choosing() ? '' : null" },
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminListResultPipe,
    ActionBar,
    Alert,
    Badge,
    Button,
    Dialog,
    Drawer,
    EmptyState,
    ErrorState,
    FormFieldWrapper,
    Icon,
    MenuButton,
    Pagination,
    MatSnackBarModule,
    ListSelectAll,
    ListRows,
    ActiveFilters,
    ListFilters,
    ListToolbar,
    MediaDocumentTile,
    MediaDetail,
    MediaFolders,
    MediaNavigator,
    MediaUpload,
    MediaViewer,
    NgTemplateOutlet,
    SearchField,
    Select,
    Skeleton,
    TranslocoPipe,
  ],
  selector: 'bx-media-browser',
  templateUrl: './media-browser.html',
  styleUrls: ['./media-browser.scss', './media-browser-gallery.scss', './media-usages.scss'],
})
export class MediaBrowser {
  public readonly permissions = input.required<readonly string[]>();
  public readonly userId = input('');
  /** The library route owns shared filters; dialogs keep their own collection context. */
  public readonly query = input<MediaQuery>();
  public readonly queryChanged = output<MediaQuery>();
  public readonly queryRecovered = output<MediaQuery>();
  public readonly choosing = input(false);
  /** What a caller picks: images, or documents for a link in a text (issue 2598). A document is picked alone. */
  public readonly choosingKind = input<MediaKind>('image');
  /** A picker lists, counts, searches and uploads only what can be chosen in it; the library has both (issue 2743). */
  protected readonly listKind = computed(() => (this.choosing() ? this.choosingKind() : undefined));
  protected kindText(key: string, kind = this.listKind()): string {
    return mediaKindText(key, kind);
  }
  protected readonly allLabel = computed(() =>
    this.choosing() ? this.kindText('media.releaseOption.all') : 'media.explorer.all',
  );
  protected readonly local = computed(() => this.choosing() || this.query() === undefined);
  public readonly chosen = output<MediaAsset>();
  public readonly multiple = input(false);
  public readonly picked = input<readonly MediaAsset[]>([]);
  public readonly checkingSelection = input(false);
  public readonly toggled = output<MediaAsset>();
  public readonly updated = output<MediaAsset>();
  public readonly viewerClosed = output<void>();
  protected readonly pickerDetail = signal<MediaAsset | null>(null);
  protected readonly detailOpen = signal(false);
  protected readonly pickerDetailView = viewChild(MediaDetail);
  protected readonly mayCloseDetails = (): boolean | Promise<boolean> =>
    this.pickerDetailView()?.canLeave() ?? true;
  protected readonly tileBusy = signal<string | null>(null);
  protected readonly tileErrors = signal<Readonly<Record<string, string>>>({});
  protected showDetails(item: MediaAsset): void {
    if (this.actionsBlocked()) return;
    if (!this.can('media.read')) return;
    this.pickerDetail.set(item);
    this.detailOpen.set(true);
  }
  protected dismissDetails(): void {
    this.detailOpen.set(false);
    this.pickerDetail.set(null);
  }
  protected updateTile(item: MediaAsset): void {
    this.shown.update(page =>
      page === undefined
        ? page
        : {
            ...page,
            items: page.items.map(row => (row.id === item.id ? item : row)),
          },
    );
    if (this.pickerDetail()?.id === item.id) this.pickerDetail.set(item);
    this.updated.emit(item);
  }
  protected async releaseTile(item: MediaAsset): Promise<void> {
    if (this.actionsBlocked()) return;
    if (item.trashed || this.trashView()) return;
    if (!this.can('media.publish') || item.status !== 'ready' || this.tileBusy() !== null) return;
    this.tileBusy.set(item.id);
    this.tileErrors.update(errors => ({ ...errors, [item.id]: '' }));
    try {
      const result = await this.result(
        adminMutation(
          this.api.bulkItems({
            action: 'release',
            items: [{ id: item.id, version: item.version, ...this.shownName(item) }],
          }),
          'outcome',
        ),
      );
      const entry = result.results.find(row => row.id === item.id);
      if (entry?.status === 'failed' || entry?.item === undefined || !('kind' in entry.item)) {
        this.tileErrors.update(errors => ({
          ...errors,
          [item.id]: 'media.bulk.code.' + (entry?.code ?? 'invalid'),
        }));
      } else {
        this.updateTile(entry.item);
        afterNextRender(
          () => {
            const tile = [...this.host.querySelectorAll<HTMLElement>('.asset')].find(
              row => row.dataset['mediaId'] === item.id,
            );
            (
              tile?.querySelector<HTMLElement>('.use-image button') ??
              tile?.querySelector<HTMLElement>('input')
            )?.focus();
          },
          { injector: this.injector },
        );
      }
    } catch (error) {
      this.tileErrors.update(errors => ({
        ...errors,
        [item.id]: mediaError(toApiError(error), 'save'),
      }));
    } finally {
      this.tileBusy.set(null);
    }
  }
  /** Seeds the release filter, for example from the dashboard link `/media?released=false`. */
  public readonly releaseFilter = input<ReleaseFilter>('all');
  protected readonly choiceId = inject(UniqueId).next('media-choice');
  protected readonly folderId = signal<string | null>(null);
  private readonly folderRevision = signal(0);
  protected readonly uploadTarget = signal<string | null>(null);
  protected readonly choosingDestination = signal(false);
  protected readonly pendingUploadTarget = signal<string | null>(null);
  protected readonly pendingUploadFolder = rxResource({
    params: () =>
      this.choosingDestination() ? (this.pendingUploadTarget() ?? undefined) : undefined,
    stream: ({ params }) => this.api.folder(params),
  });
  protected readonly pendingUploadName = computed(() =>
    this.pendingUploadTarget() === null
      ? this.text.translate('media.root')
      : this.pendingUploadFolder.hasValue()
        ? this.pendingUploadFolder.value().name
        : this.text.translate('media.folder'),
  );
  protected readonly uploadDestination = computed(() =>
    this.criteria().scope === 'all' ? this.uploadTarget() : this.folderId(),
  );
  protected readonly destinationFolder = rxResource({
    params: () => {
      const id = this.uploadDestination();
      return id ? { id, revision: this.folderRevision() } : undefined;
    },
    stream: ({ params }) => this.api.folder(params.id),
  });
  protected readonly currentFolder = rxResource({
    params: () => {
      const id = this.folderId();
      return id ? { id, revision: this.folderRevision() } : undefined;
    },
    stream: ({ params }) => this.api.folder(params.id),
  });
  protected readonly contextName = computed(() =>
    this.criteria().scope === 'all'
      ? this.text.translate(this.allLabel())
      : this.folderId() === null
        ? this.text.translate('media.root')
        : this.currentFolder.hasValue()
          ? this.currentFolder.value().name
          : this.text.translate('media.folder'),
  );
  protected readonly uploadName = computed(() =>
    this.uploadDestination() === null
      ? this.text.translate('media.root')
      : this.destinationFolder.hasValue()
        ? this.destinationFolder.value().name
        : this.text.translate('media.folder'),
  );
  private readonly preferences = inject(MediaPreferences);
  protected readonly criteria = linkedSignal({
    source: () => ({
      query: this.query(),
      userId: this.userId(),
      release: this.releaseFilter(),
      choosing: this.choosing(),
      kind: this.listKind(),
    }),
    computation: ({ query, userId, release, choosing, kind }, previous): MediaQuery => {
      const base = query ??
        previous?.value ?? {
          q: '',
          page: 1,
          folder: 'root',
          scope: 'all',
          sort: 'date',
          order: 'desc',
        };
      const state = resolveAdminListState(
        MEDIA_LIST_PROFILE,
        { page: query?.page ?? 1, size: query?.limit },
        this.preferences.readPageSize(userId),
      );
      return {
        ...base,
        kind,
        trashed: choosing ? false : base.trashed,
        ...(base.trashed && !choosing
          ? { scope: 'all' as const, folder: 'root', released: undefined }
          : {}),
        released:
          base.trashed && !choosing
            ? undefined
            : query
              ? query.released
              : previous?.source.release === release
                ? base.released
                : release === 'all'
                  ? undefined
                  : release === 'released',
        page: state.page,
        limit: state.size,
      };
    },
  });
  protected readonly pageSizes = MEDIA_PAGE_SIZES;
  private readonly currentScope = computed(() => this.criteria().scope ?? 'all');
  protected readonly view = signal<MediaView>('grid');
  private normalView:
    | {
        query: MediaQuery;
        view: MediaView;
        folders: readonly string[];
      }
    | undefined;
  /** Selection survives silent reloads within one list context and retains each last seen version. */
  protected readonly selected = signal<ReadonlyMap<string, MediaAsset>>(new Map());
  protected readonly moving = signal<readonly MediaAsset[]>([]);
  protected readonly destination = signal<string | null>(null);
  protected readonly deleting = signal<readonly MediaAsset[]>([]);
  protected readonly lifecycleAction = signal<'trash' | 'restore' | 'delete'>('trash');
  protected readonly singleLifecycle = signal(false);
  protected readonly lifecycleUsages = signal<MediaUsages | null>(null);
  protected readonly trashView = computed(
    () => !this.choosing() && this.criteria().trashed === true,
  );
  protected readonly trashCount = rxResource({
    params: () =>
      !this.choosing() && this.can('media.read')
        ? {
            account: this.userId(),
            revision: this.refreshVersion(),
            authorization: this.selectionAuthorization(),
          }
        : undefined,
    stream: () => this.api.trashCount(),
  });
  protected readonly lifecycleOptions = computed(() => {
    this.lang();
    return [
      { value: 'normal', label: this.text.translate('media.trash.normal') },
      {
        value: 'trash',
        label: this.text.translate('media.trash.count', {
          count: this.trashCount.hasValue() ? this.trashCount.value() : '…',
        }),
      },
    ];
  });
  protected readonly lifecycleLabel = computed(
    () =>
      'media.trash.' +
      (this.lifecycleAction() === 'trash'
        ? 'move'
        : this.lifecycleAction() === 'restore'
          ? 'restore'
          : 'purge'),
  );
  protected readonly lifecycleTitle = computed(() =>
    this.singleLifecycle()
      ? 'media.trash.' +
        (this.lifecycleAction() === 'trash'
          ? 'confirmMoveTitle'
          : this.lifecycleAction() === 'restore'
            ? 'confirmRestoreTitle'
            : 'confirmPurgeTitle')
      : this.lifecycleLabel(),
  );
  protected readonly lifecycleName = computed(() => {
    const item = this.deleting()[0];
    return item ? this.label(item) : '';
  });
  protected readonly lifecycleHelp = computed(() =>
    this.singleLifecycle()
      ? this.lifecycleAction() === 'trash'
        ? 'media.trash.confirmSingle'
        : this.lifecycleAction() === 'restore'
          ? !this.deleting()[0]?.folderId && this.deleting()[0]?.formerFolderName
            ? 'media.trash.confirmRestoreRoot'
            : 'media.trash.confirmRestoreSingle'
          : this.itemsText('media.confirmDelete', this.deleting())
      : 'media.trash.' +
        (this.lifecycleAction() === 'trash'
          ? 'confirmTrash'
          : this.lifecycleAction() === 'restore'
            ? 'confirmRestore'
            : 'confirmPurge'),
  );
  protected readonly releasing = signal<readonly MediaAsset[]>([]);
  /** The selection the editor wants to name (issue 2596); the dialog lists what each file would be called. */
  protected readonly naming = signal<readonly MediaAsset[]>([]);
  /** Only a file without a name gets one: a name somebody chose is never overwritten by this action. */
  protected readonly releasingPlain = computed(() =>
    this.releasing().some(item => this.staysPlain(item)),
  );
  protected readonly nameable = computed(() =>
    this.naming().filter(item => !item.publicName && !!item.publicNameSuggestion),
  );
  protected readonly outcome = signal<BulkOutcome | null>(null);
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  protected readonly undoMove = signal<
    readonly { id: string; version: number; folderId: string | null }[] | null
  >(null);
  protected readonly folderActions = MEDIA_FOLDER_ACTIONS;
  protected readonly stateTones = MEDIA_STATE_TONES;
  protected readonly navigator = viewChild(MediaNavigator);
  protected readonly toolbar = viewChild(ListToolbar);
  protected readonly thumbnail = mediaThumbnail;
  protected readonly sourceSet = mediaSourceSet;
  protected readonly typeLabel = mediaTypeLabel;
  private readonly api = inject(MediaAdminApi);
  private readonly site = toSignal(
    inject(SiteApi)
      .get()
      .pipe(catchError(() => of(null))),
    { initialValue: null },
  );
  protected readonly defaultLocale = computed(() => this.site()?.defaultLocale ?? DEFAULT_LOCALE);
  private readonly text = inject(TranslocoService);
  private readonly resultText = new AdminListResultPipe();
  private readonly destroy = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly snackbar = inject(MatSnackBar);
  private feedbackRef: MatSnackBarRef<TextOnlySnackBar> | undefined;
  private readonly queue = inject(MediaUploadQueue);
  private readonly viewer = viewChild(MediaViewer);
  protected readonly viewerContext = signal<MediaViewerContext | null>(null);
  private readonly viewerFocus = signal<{
    id: string;
    opener: HTMLElement | null;
    inspect: boolean;
    x: number;
    y: number;
  } | null>(null);
  private viewerOrigin: {
    id: string;
    opener: HTMLElement | null;
    inspect: boolean;
    x: number;
    y: number;
  } | null = null;
  private viewerModified = false;
  private readonly person = new PersonWatch(() => JSON.stringify(this.criteria()), true);
  private anchor: number | null = null;
  private keyAnchor: number | null = null;
  private reconcileUploads = false;
  private readonly lang = toSignal(this.text.langChanges$);
  protected readonly locale = computed<Locale>(() => {
    const lang = this.lang() ?? this.text.getActiveLang();
    return isLocale(lang) ? lang : DEFAULT_LOCALE;
  });
  private readonly queryState = linkedSignal({
    source: this.criteria,
    computation: (query, previous): { query: MediaQuery; transition: MediaQuery } => ({
      query,
      transition:
        !previous ||
        query.folder !== previous.source.folder ||
        query.scope !== previous.source.scope ||
        query.trashed !== previous.source.trashed
          ? query
          : previous.value.transition,
    }),
  });
  private readonly params = toSignal(toObservable(this.queryState).pipe(debounceTime(200)));
  // Resolve the first request immediately; folder navigation also loads one complete state immediately.
  private readonly assetQuery = computed(
    () => {
      const current = this.queryState();
      const debounced = this.params();
      // Retain the latest complete transition until its debounce catches up, even when a scope is revisited.
      const query =
        current.transition !== debounced?.transition ? current.transition : debounced.query;
      return { ...query, folder: query.scope === 'all' ? 'root' : (query.folder ?? 'root') };
    },
    { equal: (left, right) => sameQuery(left, right) },
  );
  private readonly refreshVersion = signal(0);
  // Non-reactive: setting the guard must not reissue the original routed request before navigation completes.
  private recoveryTarget: MediaQuery | undefined;
  private recoverySource: MediaQuery | undefined;
  private recoveryAccount = '';
  protected readonly assets = rxResource({
    params: () =>
      this.can('media.read')
        ? {
            query: this.assetQuery(),
            refreshVersion: this.refreshVersion(),
            account: this.userId(),
            authorization: this.selectionAuthorization(),
            recovering: sameQuery(this.recoveryTarget, this.assetQuery()),
          }
        : undefined,
    // The server projects the whole page's paths in one query, including unloaded tree branches.
    stream: ({ params }) => {
      if (params.recovering) this.recoveryTarget = undefined;
      return this.api.list(params.query).pipe(
        retryOnceAfterUnavailable(),
        map(page => {
          const size = params.query.limit ?? DEFAULT_MEDIA_PAGE_SIZE;
          const last = Math.max(1, Math.ceil(page.total / size));
          if (
            !Number.isSafeInteger(page.total) ||
            page.total < 0 ||
            !Number.isSafeInteger(page.pages) ||
            page.pages < 0 ||
            page.page !== (params.query.page ?? 1) ||
            (page.pages !== Math.ceil(page.total / size) &&
              !(page.total === 0 && page.pages === 1)) ||
            page.items.length > size ||
            (page.page > last && (params.recovering || page.items.length > 0))
          )
            throw new Error('Invalid media page');
          return {
            ...page,
            query: { ...params.query },
            revision: params.refreshVersion,
            account: params.account,
          };
        }),
      );
    },
  });
  /**
   * What the gallery shows. A reload with the same query keeps the order of the tiles already on screen and appends
   * new ones, and a reload in flight keeps the previous tiles, so a refresh never re-sorts or blanks the gallery.
   * Tiles never outlive the account or the permissions they were read with (as `listResource`).
   */
  protected readonly shown = linkedSignal<
    { readonly next: Shown | undefined; readonly access: string },
    Shown | undefined
  >({
    source: () => ({
      next: this.assets.hasValue() ? this.assets.value() : undefined,
      access: this.selectionAuthorization(),
    }),
    computation: ({ next, access }, previous) => {
      const before = previous?.source.access === access ? previous.value : undefined;
      if (next === undefined) return before;
      if (before === undefined || !sameQuery(before.query, next.query)) return next;
      const fresh = new Map(next.items.map(item => [item.id, item]));
      const kept = before.items.flatMap(item => fresh.get(item.id) ?? []);
      const added = next.items.filter(item => !before.items.some(row => row.id === item.id));
      return { ...next, items: [...kept, ...added] };
    },
  });
  /** Retained tiles are never evidence that the latest request succeeded. */
  private readonly requestedQuery = computed(() => {
    const query = this.criteria();
    return { ...query, folder: query.scope === 'all' ? 'root' : (query.folder ?? 'root') };
  });
  private readonly response = computed(() => {
    const page = this.assets.hasValue() ? this.assets.value() : undefined;
    return this.can('media.read') &&
      !this.assets.isLoading() &&
      !this.assets.error() &&
      page?.revision === this.refreshVersion() &&
      page.account === this.userId() &&
      sameQuery(page.query, this.requestedQuery())
      ? page
      : undefined;
  });
  protected readonly current = computed(() => {
    const page = this.response();
    return page && page.page <= Math.max(1, Math.ceil(page.total / this.pageSize()))
      ? page
      : undefined;
  });
  protected readonly pageSize = computed(() => this.criteria().limit ?? DEFAULT_MEDIA_PAGE_SIZE);
  protected readonly listState = computed<'success' | 'loading' | 'error'>(() => {
    if (this.current()) return 'success';
    // Criteria change immediately; the debounced request may still contain an older error.
    if (!sameQuery(this.assetQuery(), this.requestedQuery())) return 'loading';
    return this.assets.error() ? 'error' : 'loading';
  });
  protected readonly forbidden = computed(
    () =>
      !this.can('media.read') ||
      (sameQuery(this.assetQuery(), this.requestedQuery()) &&
        this.assets.error() !== undefined &&
        [401, 403].includes(toApiError(this.assets.error()).status)),
  );
  protected readonly actionsBlocked = computed(
    () => this.listState() !== 'success' || !this.can('media.read'),
  );
  /** Without the right to read the gallery is out of reach as well, but no answer will bring the focus back. */
  private readonly waiting = computed(
    () => this.listState() === 'loading' && this.can('media.read'),
  );
  /** The skeleton of the first load; later the retained tiles stay, and the gallery is inert until the answer. */
  private readonly listLoading = computed(
    () =>
      this.listState() === 'loading' &&
      (this.shown()?.account !== this.userId() ||
        this.rows().length === 0 ||
        (!this.current() && this.response() !== undefined)),
  );
  protected readonly collection: ListSource = {
    isLoading: () => this.listState() === 'loading',
    hasValue: () => !this.listLoading(),
    stale: () => this.waiting(),
  };
  /**
   * Uploads that belong into the current view: their slot is reserved in the gallery from the start. Of a batch larger
   * than the page the last ones, which the library shows when it is read again; the dock lists and counts them all.
   */
  private readonly hiddenUploads = signal<ReadonlySet<string>>(new Set());
  private readonly uploadSlots = computed<readonly UploadItem[]>(() => {
    const criteria = this.criteria();
    // Only in the order where new uploads belong at the start of page 1 do their slots make sense.
    if (!this.slotsAllowed()) return [];
    return this.queue
      .items()
      .filter(
        item =>
          !['failed', 'decision', 'skipped'].includes(item.state) &&
          !item.asset?.trashed &&
          (!item.asset || !this.hiddenUploads().has(item.asset.id)) &&
          (criteria.scope === 'all' ||
            criteria.scope === 'subtree' ||
            (item.folderId ?? null) === this.folderId()),
      )
      .slice(-this.pageSize());
  });
  private readonly slotsAllowed = computed(() => {
    const criteria = this.criteria();
    return (
      !this.choosing() &&
      !this.trashView() &&
      !criteria.q &&
      (criteria.page ?? 1) === 1 &&
      criteria.released !== true &&
      (criteria.sort ?? 'date') === 'date' &&
      (criteria.order ?? 'desc') === 'desc'
    );
  });
  protected readonly rows = computed<readonly GalleryRow[]>(() => {
    const page = this.shown();
    if (page === undefined) return [];
    const visible = page.items.filter(item => !this.choosing() || !item.trashed);
    const slots = this.uploadSlots();
    const claimed = new Set(slots.flatMap(slot => (slot.asset ? [slot.asset.id] : [])));
    const fresh = new Map(page.items.map(item => [item.id, item]));
    const others = visible.filter(item => !claimed.has(item.id));
    // On a full page the oldest files make room at once, as they do when the library is read again.
    const kept = slots.length > 0 ? this.pageSize() - slots.length : others.length;
    const tiles = [
      ...others.slice(0, kept).map(item => ({ key: item.id, item, tile: item })),
      ...slots.map(slot => {
        const key = `upload-${slot.key}`;
        const loaded = slot.asset ? fresh.get(slot.asset.id) : undefined;
        if (slot.state !== 'ready' || !slot.asset)
          return { key, item: null, tile: slot.asset ?? this.comingAsset(slot) };
        // The queue knows the ready state first; a loaded copy wins as soon as it is at least as new.
        const item = loaded && loaded.version >= slot.asset.version ? loaded : slot.asset;
        return { key, item, tile: item };
      }),
    ];
    let index = 0;
    return tiles.map(tile => ({ ...tile, index: tile.item === null ? -1 : index++ }));
  });
  /** The new file as the library will show it, before the server has answered. */
  private comingAsset({ file, folderId }: UploadItem): MediaAsset {
    const folder = this.currentFolder.hasValue() ? this.currentFolder.value() : undefined;
    return {
      id: '',
      kind: mediaFileKind(file),
      key: null,
      status: 'processing',
      releaseState: 'protected',
      releaseRevision: 0,
      publicUrl: null,
      originalUrl: null,
      width: null,
      height: null,
      variants: [],
      alt: {},
      title: {},
      filename: file.name,
      folderId,
      folderPath: folder?.id === folderId ? folder?.breadcrumbs : undefined,
      version: 0,
    };
  }
  protected readonly selectable = computed(() =>
    this.rows().flatMap(row =>
      row.item && (!this.choosing() || !row.item.trashed) ? [row.item] : [],
    ),
  );
  protected readonly selectedItems = computed(() => [...this.selected().values()]);
  protected readonly allSelected = computed(
    () =>
      this.selectable().length > 0 && this.selectable().every(item => this.selected().has(item.id)),
  );
  protected readonly releaseValue = computed<ReleaseFilter>(() => {
    const released = this.criteria().released;
    return released === undefined ? 'all' : released ? 'released' : 'unreleased';
  });
  protected readonly releaseOptions = computed(() =>
    this.options(['all', 'unreleased', 'released'], 'media.releaseOption.'),
  );
  /** Offered while more images match across pages than are currently selected. */
  protected readonly moreMatching = computed(() => {
    const page = this.current();
    return page !== undefined && page.pages > 1 && this.selectedItems().length < page.total;
  });
  protected readonly problem = computed(() => ({
    title: this.text.translate(this.kindText(mediaError(this.assets.error(), 'load'))),
  }));
  protected readonly scopes = computed(() =>
    this.options(['folder', 'subtree', 'all'], 'media.scope.'),
  );
  protected readonly sorts = computed(() => this.options(['date', 'name', 'size'], 'media.sort.'));
  protected readonly orders = computed(() => this.options(['desc', 'asc'], 'media.order.'));
  /** Where the search looks without a choice: in the open folder, or everywhere while none is open. */
  private readonly usualScope = computed(() => (this.folderId() === null ? 'all' : 'folder'));
  protected readonly activeFilters = computed<readonly ActiveFilter[]>(() => {
    this.locale();
    const { q, scope } = this.criteria();
    const text = (key: string): string => this.text.translate<string>('media.' + key);
    const search = searchChip('q', this.text.translate(this.kindText('media.search')), q);
    if (this.trashView())
      return [...search, { key: 'trashed', name: text('trash.view'), label: text('trash.label') }];
    return [
      ...search,
      ...choiceChip(
        'released',
        text('releaseFilter'),
        this.releaseOptions(),
        this.releaseValue(),
        'all',
      ),
      ...choiceChip('scope', text('searchScope'), this.scopes(), scope, this.usualScope()),
    ];
  });
  /** Of the selected files, those on this page: the selection reaches across pages. */
  protected readonly selectedHere = computed(
    () => this.selectable().filter(item => this.selected().has(item.id)).length,
  );
  protected readonly bulkActions = computed((): readonly ListAction<SelectionAction>[] => {
    this.locale();
    if (this.choosing()) return [];
    const trash = this.trashView();
    const text = (key: string): string => this.text.translate<string>('media.' + key);
    const actions: readonly ListAction<SelectionAction>[] = [
      ...(this.can('media.publish') && !trash
        ? [{ id: 'release' as const, label: text('bulk.release') }]
        : []),
      ...(this.can('media.update') && !trash
        ? [
            { id: 'move' as const, label: text('move') },
            { id: 'name' as const, label: text('bulk.assignNames') },
          ]
        : []),
      ...(this.can('media.delete') && trash
        ? [{ id: 'restore' as const, label: text('trash.restore') }]
        : []),
      ...(this.can('media.delete')
        ? [
            {
              id: 'remove' as const,
              label: text(trash ? 'trash.purge' : 'trash.move'),
              ...REMOVES,
            },
          ]
        : []),
    ];
    if (actions.length === 0 || !this.moreMatching()) return actions;
    const count = this.shown()?.total ?? 0;
    const label = this.text.translate<string>('media.bulk.selectAllMatching', { count });
    return [{ id: 'matching', label, kind: 'select' }, ...actions];
  });
  protected readonly releaseConfirmationKey = computed(
    () =>
      `admin.selection.confirmation.${new Intl.PluralRules(this.locale()).select(this.releasing().length)}`,
  );
  protected readonly namingConfirmationKey = computed(
    () =>
      `admin.selection.confirmation.${new Intl.PluralRules(this.locale()).select(this.naming().length)}`,
  );
  private readonly selectionAuthorization = computed(() =>
    JSON.stringify([this.userId(), this.permissions()]),
  );
  private readonly selectionContext = computed(() => {
    const { q, scope, folder, released, trashed, page, limit, sort, order } = this.criteria();
    return JSON.stringify([
      this.selectionAuthorization(),
      this.choosing(),
      q,
      scope,
      folder,
      released,
      trashed,
      this.folderId(),
      ...(this.choosing() ? [] : [page, limit, sort, order]),
    ]);
  });
  constructor() {
    effect(() => {
      this.selectionAuthorization();
      untracked(() => {
        this.normalView = undefined;
        this.outcome.set(null);
        this.undoMove.set(null);
        this.feedbackRef?.dismiss();
      });
    });
    effect(() => {
      const query = this.requestedQuery();
      const account = this.userId();
      if (
        account !== this.recoveryAccount ||
        (!sameQuery(this.recoverySource, query) && !sameQuery(this.recoveryTarget, query))
      ) {
        this.recoveryTarget = undefined;
        this.recoverySource = undefined;
      }
    });
    effect(() => {
      this.userId();
      if (!this.forbidden()) return;
      untracked(() => {
        this.moving.set([]);
        this.deleting.set([]);
        this.releasing.set([]);
        this.naming.set([]);
      });
    });
    effect(() => {
      const page = this.response();
      if (!page || page.page <= Math.max(1, Math.ceil(page.total / this.pageSize()))) return;
      untracked(() => {
        const query = { ...page.query, page: Math.max(1, Math.ceil(page.total / this.pageSize())) };
        if (sameQuery(this.recoveryTarget, query)) return;
        this.recoveryTarget = query;
        this.recoverySource = page.query;
        this.recoveryAccount = this.userId();
        if (this.local()) this.criteria.set(query);
        else this.queryRecovered.emit(query);
      });
    });
    afterRenderEffect(onCleanup => {
      if (this.shown() === undefined || typeof ResizeObserver === 'undefined') return;
      this.rows();
      this.view();
      const gallery = this.host.querySelector<HTMLElement>('.gallery');
      if (!gallery) return;
      const images = [...gallery.querySelectorAll<HTMLImageElement>('.preview img')];
      const measure = (): void => {
        for (const image of images) {
          const width = image.getBoundingClientRect().width;
          if (width > 0) image.sizes = `${Math.ceil(width)}px`;
        }
      };
      const observer = new ResizeObserver(measure);
      observer.observe(gallery);
      for (const image of images) observer.observe(image);
      measure();
      onCleanup(() => observer.disconnect());
    });
    afterRenderEffect(() => {
      if (!this.choosing() || !this.multiple() || this.checkingSelection()) return;
      const picked = new Set(this.picked().map(item => item.id));
      this.rows();
      for (const tile of this.host.querySelectorAll<HTMLElement>('[data-media-id]')) {
        const checkbox = tile.querySelector<HTMLInputElement>('input[type=checkbox]');
        if (checkbox) checkbox.checked = picked.has(tile.dataset['mediaId'] ?? '');
      }
    });
    afterRenderEffect(() => {
      const target = this.viewerFocus();
      if (!target || this.viewerContext() || this.assets.isLoading()) return;
      this.viewerFocus.set(null);
      if (this.person.goneOn()) return;
      const opener = target.opener?.isConnected
        ? target.opener
        : (this.host.querySelector<HTMLElement>(
            target.inspect
              ? `[data-media-id="${target.id}"] .detail-entry button`
              : `[data-media-id="${target.id}"] .view-image, [data-media-id="${target.id}"] .image-title`,
          ) ?? this.host.querySelector<HTMLElement>('.gallery, .search input'));
      opener?.focus({ preventScroll: true });
      const viewport = this.document.defaultView;
      if (
        viewport &&
        this.person.still() &&
        (viewport.scrollX !== target.x || viewport.scrollY !== target.y)
      )
        viewport.scrollTo(target.x, target.y);
    });
    effect(() => {
      this.view.set(this.preferences.read(this.userId()));
    });
    effect(() => {
      const query = this.query();
      const trash = this.trashView();
      untracked(() => {
        if (query) {
          this.folderId.set(trash || query.folder === 'root' ? null : (query.folder ?? null));
        }
      });
    });
    effect(() => {
      const userId = this.userId();
      const limit = this.criteria().limit;
      // Never persist a default on behalf of an account whose identity has not resolved yet.
      if (userId && limit !== undefined) this.preferences.writePageSize(userId, limit);
    });
    effect(() => {
      this.selectionContext();
      untracked(() => {
        this.clearSelection();
        this.moving.set([]);
        this.deleting.set([]);
        this.releasing.set([]);
        this.naming.set([]);
      });
    });
    effect(() => {
      const page = this.current();
      if (page === undefined) return;
      // A reload brings the current versions of the selected images that are on screen.
      untracked(() => {
        const current = this.selected();
        const next = new Map(current);
        for (const item of page.items) if (next.has(item.id)) next.set(item.id, item);
        if ([...next].some(([id, item]) => current.get(id) !== item)) this.selected.set(next);
      });
    });
    effect(() => {
      const page = this.shown();
      if (page === undefined || this.assets.isLoading()) return;
      untracked(() => {
        if (!this.reconcileUploads) return;
        this.reconcileUploads = false;
        if (this.slotsAllowed())
          this.hiddenUploads.set(
            new Set(
              this.queue
                .items()
                .flatMap(row =>
                  row.state === 'ready' &&
                  row.asset &&
                  !page.items.some(item => item.id === row.asset?.id)
                    ? [row.asset.id]
                    : [],
                ),
            ),
          );
      });
    });
    // A finished batch of uploads reloads the library once, without blanking or re-sorting the gallery.
    effect(() => {
      if (this.queue.active() === 0 && this.queue.ready() > 0) untracked(() => this.reload());
    });
    this.destroy.onDestroy(() => {
      // Picker selection tears down this view during rendering. Dismiss only its own feedback afterwards.
      const ref = this.feedbackRef;
      queueMicrotask(() => ref?.dismiss());
    });
  }
  protected can(action: string): boolean {
    return this.permissions().includes(action);
  }
  /** The name a release or "Assign names" gives: the one an editor chose, else the server's proposal (issue 2596). */
  protected releaseName(item: MediaAsset): string {
    return item.publicName ?? item.publicNameSuggestion ?? '';
  }
  /**
   * The name a release sends for a file that has none: the proposal the tile and the release dialog show for it. The
   * server derives no name, so a file released without it is public under its plain address.
   */
  private shownName(item: MediaAsset): { readonly name?: string } {
    const name = this.releaseName(item);
    return item.publicName || this.staysPlain(item) || name === '' ? {} : { name };
  }
  /**
   * A file that is public with its current previews and has no name: a release answers `unchanged` for it and gives
   * it none, so the dialog promises none and points to "Assign names".
   */
  protected staysPlain(item: MediaAsset): boolean {
    return item.releaseState === 'public' && item.releaseCurrent === true && !item.publicName;
  }
  /** The title a release of a document makes public with it (issue 2598). */
  protected readonly publicTitle = mediaPublicTitle;
  /** An image nobody has described is not released (issue 2598), so no release names it. */
  protected lacksAlt(item: MediaAsset): boolean {
    return (
      item.kind === 'image' &&
      item.releaseState !== 'public' &&
      !Object.values(item.alt).some(text => (text ?? '').trim() !== '')
    );
  }
  protected label(item: MediaAsset): string {
    return (
      mediaLabel(item, this.locale(), this.defaultLocale()) || this.text.translate('media.untitled')
    );
  }
  protected folderName(item: MediaAsset): string {
    if (!item.folderId) return this.text.translate('media.root');
    const path = item.folderPath?.map(crumb => crumb.name).join(' / ');
    return path !== undefined && path.length > 0 ? path : this.text.translate('media.folder');
  }
  protected chooseUploadDestination(): void {
    this.pendingUploadTarget.set(this.uploadTarget());
    this.choosingDestination.set(true);
  }
  protected useUploadDestination(): void {
    if (this.pendingUploadTarget() !== null && !this.pendingUploadFolder.hasValue()) return;
    this.uploadTarget.set(this.pendingUploadTarget());
    this.choosingDestination.set(false);
  }
  protected changeView(view: MediaView): void {
    this.view.set(view);
    this.preferences.write(this.userId(), view);
  }
  protected search(q: string): void {
    this.changeQuery({ q: q.slice(0, 200), page: 1 });
  }
  protected async clearFilter(key: string): Promise<void> {
    if (key === 'q') this.search('');
    else if (key === 'released') this.releasedFilter('all');
    else if (key === 'scope') await this.scope(this.usualScope());
    else await this.lifecycleView('normal');
  }
  /** In one step, because every change is a new address. Leaving the trash brings back the library as it was. */
  protected async clearFilters(): Promise<void> {
    if (this.trashView()) {
      this.search('');
      await this.lifecycleView('normal');
    } else if (await this.canLeave()) {
      this.closeViewer();
      this.changeQuery({ q: '', released: undefined, scope: this.usualScope(), page: 1 });
    }
  }
  protected paginate(change: PaginationChange): void {
    if (this.actionsBlocked() || mediaPageSize(change.size) === undefined) return;
    if (change.size !== this.pageSize()) {
      this.preferences.writePageSize(this.userId(), change.size);
      this.changeQuery({ limit: change.size, page: 1 });
    } else if (this.local()) this.changeQuery({ page: change.page });
  }
  private changeQuery(patch: MediaQuery): void {
    this.criteria.update(value => {
      const query = { ...value, ...patch };
      const state = resolveAdminListState(MEDIA_LIST_PROFILE, {
        page: query.page,
        size: query.limit,
      });
      return { ...query, page: state.page, limit: state.size };
    });
    this.queryChanged.emit(this.criteria());
  }
  protected async lifecycleView(value: string): Promise<void> {
    if (
      this.choosing() ||
      (value !== 'normal' && value !== 'trash') ||
      (value === 'trash') === this.trashView() ||
      !(await this.canLeave())
    )
      return;
    this.closeViewer();
    if (value === 'trash') {
      const query = { ...this.criteria() };
      const ancestors = this.currentFolder.hasValue()
        ? this.currentFolder
            .value()
            .breadcrumbs.map(crumb => crumb.id)
            .reverse()
        : [];
      this.normalView = {
        query,
        view: this.view(),
        folders: [
          ...new Set(
            [query.folder, ...ancestors].filter((id): id is string => !!id && id !== 'root'),
          ),
        ],
      };
      this.folderId.set(null);
      this.changeQuery({
        trashed: true,
        folder: 'root',
        scope: 'all',
        released: undefined,
        page: 1,
      });
      return;
    }
    const saved = this.normalView;
    const authorization = this.selectionAuthorization();
    const context = this.selectionContext();
    try {
      let folder = 'root';
      for (const id of saved?.folders ?? []) {
        try {
          await this.result(this.api.folder(id));
          folder = id;
          break;
        } catch (error) {
          if (toApiError(error).status !== 404) throw error;
        }
      }
      if (
        this.destroy.destroyed ||
        authorization !== this.selectionAuthorization() ||
        context !== this.selectionContext()
      )
        return;
      this.folderId.set(folder === 'root' ? null : folder);
      if (saved) this.changeView(saved.view);
      this.changeQuery({
        ...(saved?.query ?? { folder: 'root', scope: 'all', released: undefined, page: 1 }),
        folder,
        trashed: false,
      });
      this.normalView = undefined;
    } catch (error) {
      if (
        this.destroy.destroyed ||
        authorization !== this.selectionAuthorization() ||
        context !== this.selectionContext()
      )
        return;
      this.error.set(mediaError(error, 'folders'));
    }
  }
  protected async scope(scope: string): Promise<void> {
    if (this.trashView()) return;
    if (
      (scope !== 'folder' && scope !== 'subtree' && scope !== 'all') ||
      scope === this.currentScope() ||
      !(await this.canLeave())
    )
      return;
    this.closeViewer();
    if (scope === 'all') {
      this.folderId.set(null);
      this.uploadTarget.set(null);
    }
    this.changeQuery({
      folder: this.folderId() ?? 'root',
      scope,
      page: 1,
    });
  }
  protected releasedFilter(value: string): void {
    if (this.trashView()) return;
    if (value !== 'all' && value !== 'released' && value !== 'unreleased') return;
    this.changeQuery({
      released: value === 'all' ? undefined : value === 'released',
      page: 1,
    });
  }
  protected sort(sort: string): void {
    if (sort === 'date' || sort === 'name' || sort === 'size') this.changeQuery({ sort, page: 1 });
  }
  protected order(order: string): void {
    if (order === 'asc' || order === 'desc') this.changeQuery({ order, page: 1 });
  }
  protected async navigate(folderId: string | null): Promise<void> {
    if (this.trashView()) return;
    if (!(await this.canLeave())) return;
    this.closeViewer();
    this.folderId.set(folderId);
    this.changeQuery({
      folder: folderId ?? 'root',
      scope: 'folder',
      page: 1,
    });
  }
  protected choose(item: MediaAsset): void {
    if (item.trashed || this.checkingSelection()) return;
    if (this.actionsBlocked()) return;
    if (
      !this.multiple() &&
      this.can('media.read') &&
      item.kind === this.choosingKind() &&
      item.status === 'ready'
    )
      this.chosen.emit(item);
  }
  protected pickOrder(item: MediaAsset): number {
    return this.picked().findIndex(row => row.id === item.id) + 1;
  }
  protected toggle(item: MediaAsset, event?: Event): void {
    if (item.trashed) return;
    if (this.actionsBlocked()) return;
    if (
      this.choosing() &&
      this.multiple() &&
      this.can('media.read') &&
      item.kind === 'image' &&
      item.status === 'ready'
    )
      this.toggled.emit(item);
    if (!event) return;
    // The parent updates picked during rendering. Keep native activation intact until then;
    // also reconcile a rejected selection, whose unchanged binding would not reset the checkbox.
    const checkbox = event.target as HTMLInputElement;
    afterNextRender(
      () => {
        if (!this.checkingSelection()) checkbox.checked = this.pickOrder(item) > 0;
      },
      { injector: this.injector },
    );
  }
  protected select(index: number, event: MouseEvent): void {
    this.toggleAt(index, event.shiftKey);
  }
  private toggleAt(index: number, range: boolean): void {
    if (this.actionsBlocked()) return;
    const rows = this.selectable();
    const item = rows[index];
    if (!item) return;
    const next = new Map(this.selected());
    const checked = !next.has(item.id);
    const start = range && this.anchor !== null ? Math.min(index, this.anchor) : index;
    const end = range && this.anchor !== null ? Math.max(index, this.anchor) : index;
    for (const row of rows.slice(start, end + 1)) {
      if (checked) next.set(row.id, row);
      else next.delete(row.id);
    }
    this.selected.set(next);
    this.anchor = index;
  }
  /** Shift+arrow and Shift+click extend the selection from the anchor to the focused image. */
  private extendTo(anchor: number, index: number): void {
    const next = new Map(this.selected());
    for (const row of this.selectable().slice(Math.min(anchor, index), Math.max(anchor, index) + 1))
      next.set(row.id, row);
    this.selected.set(next);
    this.anchor = anchor;
  }
  protected actOnSelection(action: SelectionAction): void {
    const items = this.selectedItems();
    if (action === 'matching') void this.selectEverything();
    else if (action === 'release') this.askRelease(items);
    else if (action === 'move') this.startMove(items);
    else if (action === 'name') this.askNames(items);
    else if (action === 'restore') this.askRestore(items);
    else void this.askDelete(items);
  }
  protected selectAll(): void {
    if (this.actionsBlocked()) return;
    this.selected.set(
      this.allSelected()
        ? new Map()
        : new Map(this.selectable().map(item => [item.id, item] as const)),
    );
  }
  /** Selects every image the current search matches, across pages, up to the bulk limit. */
  protected async selectEverything(): Promise<void> {
    if (this.busy() || this.actionsBlocked()) return;
    await this.run(async () => {
      const context = this.criteria();
      const account = this.userId();
      const authorization = this.selectionAuthorization();
      const revision = this.refreshVersion();
      const query = { ...context, limit: 96 };
      const found = new Map<string, MediaAsset>();
      let pages = 1;
      for (let page = 1; page <= pages && found.size < MEDIA_BULK_LIMIT; page++) {
        const result = await this.result(this.api.list({ ...query, page }));
        if (
          context !== this.criteria() ||
          account !== this.userId() ||
          authorization !== this.selectionAuthorization() ||
          revision !== this.refreshVersion() ||
          this.actionsBlocked()
        )
          return;
        pages = result.pages;
        for (const item of result.items) found.set(item.id, item);
      }
      const limited = [...found.values()].slice(0, MEDIA_BULK_LIMIT);
      this.selected.set(new Map(limited.map(item => [item.id, item] as const)));
      this.limited.set((this.shown()?.total ?? 0) > MEDIA_BULK_LIMIT);
    });
  }
  private readonly limited = linkedSignal(() => {
    this.selected();
    return false;
  });
  /** Without the files nobody sees what an action would change. The selection comes back when the retry succeeds. */
  protected readonly selectionCount = computed(() =>
    this.choosing() || this.listState() === 'error' ? 0 : this.selected().size,
  );
  /** "200 selected" alone does not say why the rest is not. */
  protected readonly selectionStatus = computed(() => {
    this.lang();
    const count = this.selectionCount();
    if (count > 0 && this.limited())
      return this.text.translate<string>('media.bulk.limit', { max: MEDIA_BULK_LIMIT });
    const plural = new Intl.PluralRules(this.locale()).select(count);
    return this.text.translate<string>(`media.bulk.selected.${plural}`, { count });
  });
  protected clearSelection(): void {
    this.selected.set(new Map());
    this.anchor = null;
  }
  protected navigateItems(event: KeyboardEvent): void {
    if (this.actionsBlocked()) return;
    if (
      (event.ctrlKey || event.metaKey) &&
      event.key.toLowerCase() === 'a' &&
      this.bulkActions().length > 0
    ) {
      event.preventDefault();
      this.selected.set(new Map(this.selectable().map(item => [item.id, item] as const)));
      return;
    }
    if (event.key === 'Escape' && this.selected().size > 0 && !this.choosing()) {
      this.clearSelection();
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key))
      return;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const row = target.closest<HTMLElement>('.asset');
    const collection = row?.parentElement ?? target.closest<HTMLElement>('.gallery');
    if (!collection) return;
    const rows = [...collection.querySelectorAll<HTMLElement>('.asset:not(.placeholder)')].filter(
      asset => !this.multiple() || asset.querySelector('input:not([disabled])') !== null,
    );
    const index = row ? rows.indexOf(row) : -1;
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? rows.length - 1
          : index + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1);
    event.preventDefault();
    const nextRow = rows[Math.max(0, Math.min(rows.length - 1, next))];
    if (event.shiftKey && this.bulkActions().length > 0 && nextRow) {
      // Shift+arrow grows the selection from the image where the key press series started.
      const from = this.selectable().findIndex(item => item.id === row?.dataset['mediaId']);
      const to = this.selectable().findIndex(item => item.id === nextRow.dataset['mediaId']);
      this.keyAnchor ??= from >= 0 ? from : to;
      if (to >= 0) this.extendTo(this.keyAnchor, to);
    } else this.keyAnchor = null;
    (
      nextRow?.querySelector<HTMLElement>('input') ?? nextRow?.querySelector<HTMLElement>('button')
    )?.focus();
  }
  public openUploaded(asset: MediaAsset): Promise<void> {
    return this.openViewer(asset, undefined, true);
  }
  public canLeave(): boolean | Promise<boolean> {
    return this.viewer()?.canLeave() ?? true;
  }
  protected async openViewer(item: MediaAsset, event?: Event, inspect = false): Promise<void> {
    const source = event?.currentTarget ?? this.document.activeElement;
    const target = source instanceof HTMLElement ? source : null;
    const opener = target?.matches('button')
      ? target
      : (target?.querySelector<HTMLElement>('button') ?? target);
    if (
      (event !== undefined && this.actionsBlocked()) ||
      (this.choosing() && event !== undefined) ||
      !this.can('media.read')
    )
      return;
    const page = this.shown();
    const index = this.selectable().findIndex(row => row.id === item.id);
    // Ctrl/Cmd-click toggles and Shift-click extends the selection instead of opening the image.
    if (event instanceof MouseEvent && (event.ctrlKey || event.metaKey || event.shiftKey)) {
      event.preventDefault();
      this.toggleAt(index, event.shiftKey);
      return;
    }
    if (!(await this.canLeave()) || !this.can('media.read')) return;
    this.viewerModified = false;
    this.viewerOrigin = {
      id: item.id,
      opener,
      inspect,
      x: this.document.defaultView?.scrollX ?? 0,
      y: this.document.defaultView?.scrollY ?? 0,
    };
    this.viewerContext.set({
      assetId: item.id,
      inspect,
      query: { ...(page?.query ?? this.criteria()) },
      page:
        page && index >= 0
          ? {
              items: [...this.selectable()],
              total: page.total,
              page: page.page,
              pages: page.pages,
            }
          : { items: [item], total: 1, page: 1, pages: 1 },
    });
  }
  protected viewerChanged(): void {
    this.viewerModified = true;
  }
  protected closeViewer(): void {
    const wasOpen = this.viewerContext() !== null;
    this.viewerContext.set(null);
    if (this.viewerModified) {
      this.reconcileUploads = true;
      this.refreshVersion.update(value => value + 1);
    }
    this.person.start();
    this.viewerFocus.set(this.viewerOrigin);
    this.viewerOrigin = null;
    this.viewerModified = false;
    if (wasOpen) this.viewerClosed.emit();
  }
  protected moveFromViewer(item: MediaAsset): void {
    if (item.trashed || this.trashView() || this.choosing()) return;
    if (!this.can('media.update') || this.forbidden() || this.busy()) return;
    // The viewer's saved record remains the requested target while a list reload settles.
    this.destination.set(this.folderId());
    this.moving.set([item]);
    this.error.set('');
    this.closeViewer();
  }
  protected startMove(items: readonly MediaAsset[]): void {
    if (
      this.trashView() ||
      this.choosing() ||
      !this.can('media.update') ||
      items.some(item => item.trashed)
    )
      return;
    if (this.actionsBlocked()) return;
    this.destination.set(this.folderId());
    this.moving.set(items);
    this.error.set('');
  }
  /** A document alone, as from its detail view, is called one; several files keep the texts of the library. */
  protected itemsText(key: string, items: readonly MediaAsset[]): string {
    return this.kindText(key, items.length === 1 ? items[0]?.kind : undefined);
  }
  protected async move(): Promise<void> {
    if (this.trashView() || this.choosing()) return;
    if (this.actionsBlocked()) return;
    if (!this.can('media.update') || !this.moving().length) return;
    await this.run(async () => {
      const items = this.moving();
      const context = this.selectionContext(),
        authorization = this.selectionAuthorization();
      const result = await this.bulk('move', items, this.destination());
      if (authorization !== this.selectionAuthorization() || this.destroy.destroyed) return;
      this.moving.set([]);
      this.closeViewer();
      const moved = result.results.flatMap(row =>
        row.status === 'ok' && row.item
          ? [{ id: row.id, version: row.item.version, folderId: row.previousFolderId ?? null }]
          : [],
      );
      this.undoMove.set(moved.length ? moved : null);
      const text = this.itemsText('media.moved', items);
      this.finish('move', items, result, text, context, moved.length > 0);
    });
  }
  protected async undo(): Promise<void> {
    if (this.busy()) return;
    const moved = this.undoMove();
    if (!moved || !this.can('media.update')) return;
    await this.run(async () => {
      for (const folderId of new Set(moved.map(row => row.folderId))) {
        const group = moved.filter(row => row.folderId === folderId);
        await this.result(
          adminMutation(
            this.api.bulkItems({
              action: 'move',
              items: group.map(row => ({ id: row.id, version: row.version })),
              folderId,
            }),
            'outcome',
          ),
        );
      }
      this.undoMove.set(null);
      this.reload();
      this.feedback('media.undone');
    });
  }
  protected askRelease(items: readonly MediaAsset[]): void {
    if (this.trashView() || this.choosing() || items.some(item => item.trashed)) return;
    if (this.actionsBlocked()) return;
    if (!this.can('media.publish') || !items.length) return;
    this.error.set('');
    this.releasing.set(items);
  }
  protected async release(): Promise<void> {
    if (this.trashView() || this.choosing()) return;
    if (this.actionsBlocked()) return;
    if (!this.can('media.publish') || !this.releasing().length) return;
    await this.run(async () => {
      const items = this.releasing();
      const context = this.selectionContext(),
        authorization = this.selectionAuthorization();
      const result = await this.bulk('release', items);
      if (authorization !== this.selectionAuthorization() || this.destroy.destroyed) return;
      this.releasing.set([]);
      this.finish('release', items, result, 'media.bulk.released', context);
    });
  }
  /**
   * Names for files that have none, also for files that are public already: this is how the files from before names
   * existed get theirs in one go. The dialog shows every name first, and exactly these names are sent.
   */
  protected askNames(items: readonly MediaAsset[]): void {
    if (this.trashView() || this.choosing() || items.some(item => item.trashed)) return;
    if (this.actionsBlocked()) return;
    if (!this.can('media.update') || !items.length) return;
    this.error.set('');
    this.naming.set(items);
  }
  protected async assignNames(): Promise<void> {
    if (this.trashView() || this.choosing()) return;
    if (this.actionsBlocked()) return;
    if (!this.can('media.update') || !this.nameable().length) return;
    await this.run(async () => {
      const items = this.nameable();
      const context = this.selectionContext(),
        authorization = this.selectionAuthorization();
      const result = await this.bulk('name', items);
      if (authorization !== this.selectionAuthorization() || this.destroy.destroyed) return;
      this.naming.set([]);
      this.finish('name', items, result, 'media.bulk.named', context);
    });
  }
  protected async askDelete(items: readonly MediaAsset[], single = false): Promise<void> {
    if (
      this.actionsBlocked() ||
      this.choosing() ||
      this.busy() ||
      !this.can('media.delete') ||
      !items.length
    )
      return;
    if (items.some(item => (item.trashed === true) !== this.trashView())) return;
    const context = this.selectionContext();
    const action = this.trashView() ? 'delete' : 'trash';
    this.error.set('');
    this.lifecycleUsages.set(null);
    this.singleLifecycle.set(single);
    this.lifecycleAction.set(action);
    if (single) {
      await this.run(async () => {
        const item = items[0];
        if (!item) return;
        const usages = await this.result(this.api.usages(item.id, this.locale()));
        if (context !== this.selectionContext() || this.actionsBlocked()) return;
        this.lifecycleUsages.set(usages);
        this.deleting.set(items);
      });
    } else this.deleting.set(items);
  }
  protected askRestore(items: readonly MediaAsset[], single = false): void {
    if (
      this.actionsBlocked() ||
      this.choosing() ||
      !this.trashView() ||
      this.busy() ||
      !this.can('media.delete') ||
      !items.length ||
      items.some(item => !item.trashed)
    )
      return;
    this.error.set('');
    this.lifecycleUsages.set(null);
    this.singleLifecycle.set(single);
    this.lifecycleAction.set('restore');
    this.deleting.set(items);
  }
  protected async remove(): Promise<void> {
    if (
      this.actionsBlocked() ||
      this.choosing() ||
      !this.can('media.delete') ||
      !this.deleting().length
    )
      return;
    const action = this.lifecycleAction();
    if ((action !== 'trash') !== this.trashView()) return;
    await this.run(async () => {
      const items = this.deleting();
      const context = this.selectionContext(),
        authorization = this.selectionAuthorization();
      const item = items[0];
      let result: MediaBulkItemsResult;
      if (this.singleLifecycle() && item && action === 'delete') {
        await this.result(
          adminMutation(
            this.api.remove(item.id, {
              version: item.version,
              confirm: true,
              usageRevision: this.lifecycleUsages()?.revision,
            }),
            'outcome',
          ),
        );
        result = {
          results: [{ id: item.id, status: 'ok' }],
          summary: { ok: 1, unchanged: 0, failed: 0 },
        };
      } else if (this.singleLifecycle() && item) {
        const usage = this.lifecycleUsages();
        const changed = await this.result(
          action === 'restore'
            ? adminMutation(this.api.restore(item.id, item.version), 'outcome')
            : adminMutation(
                this.api.trash(item.id, {
                  version: item.version,
                  confirm: true,
                  usageRevision: usage?.revision,
                }),
                'outcome',
              ),
        );
        const unchanged = changed.version === item.version;
        result = {
          results: [{ id: item.id, status: unchanged ? 'unchanged' : 'ok', item: changed }],
          summary: { ok: unchanged ? 0 : 1, unchanged: unchanged ? 1 : 0, failed: 0 },
        };
      } else result = await this.bulk(action, items);
      if (
        context !== this.selectionContext() ||
        authorization !== this.selectionAuthorization() ||
        this.destroy.destroyed
      )
        return;
      this.deleting.set([]);
      this.finish(action, items, result, 'media.bulk.deleted', context);
    });
  }
  protected uploaded(): void {
    this.feedback('media.uploaded');
  }
  /** Reloads the current page while preserving selection records and tile order. */
  protected reload(): void {
    this.recoveryTarget = undefined;
    this.refreshVersion.update(value => value + 1);
  }
  protected refresh(): void {
    this.reload();
  }
  protected foldersChanged(): void {
    this.folderRevision.update(value => value + 1);
    this.refreshVersion.update(value => value + 1);
  }
  protected failureLabel(code: MediaBulkCode): string {
    return `media.bulk.code.${code}`;
  }
  protected closeOutcome(): void {
    this.outcome.set(null);
  }
  /**
   * One request per action. Files the server could not attempt because its store was busy are sent again, twice at
   * most and after the pause the server asked for; every other outcome is final and reported per file.
   */
  private async bulk(
    action: MediaBulkAction,
    items: readonly MediaAsset[],
    folderId?: string | null,
  ): Promise<MediaBulkItemsResult> {
    const context = this.selectionContext();
    const settled = new Map<string, MediaBulkEntry>();
    let pending = items;
    for (let attempt = 0; attempt < 3 && pending.length > 0; attempt++) {
      if (attempt > 0) await this.result(timer(BUSY_PAUSE));
      if (context !== this.selectionContext()) break;
      const answer = await this.result(
        adminMutation(
          this.api.bulkItems({
            action,
            items: pending.map(row => ({
              id: row.id,
              version: row.version,
              // the name the dialog showed for this file, so that what was seen is what is stored
              ...(action === 'name' ? { name: this.releaseName(row) } : {}),
              ...(action === 'release' ? this.shownName(row) : {}),
            })),
            ...(action === 'move' ? { folderId: folderId ?? null } : {}),
          }),
          'outcome',
        ),
      );
      for (const entry of answer.results) settled.set(entry.id, entry);
      pending = items.filter(row => settled.get(row.id)?.code === 'store_unavailable');
    }
    const results = items.flatMap(row => settled.get(row.id) ?? []);
    const count = (status: MediaBulkEntry['status']): number =>
      results.filter(entry => entry.status === status).length;
    return {
      results,
      summary: { ok: count('ok'), unchanged: count('unchanged'), failed: count('failed') },
    };
  }
  /** Keeps only the images that failed selected, so the same action can be repeated for exactly those. */
  private finish(
    action: MediaBulkAction,
    items: readonly MediaAsset[],
    result: MediaBulkItemsResult,
    done: string,
    context: string,
    undoable = false,
  ): void {
    const byId = new Map(items.map(row => [row.id, row] as const));
    const failures = result.results.flatMap(row => {
      const item = byId.get(row.id);
      return row.status === 'failed' && item ? [{ item, code: row.code ?? 'invalid' }] : [];
    });
    if (context === this.selectionContext())
      this.selected.set(new Map(failures.map(failure => [failure.item.id, failure.item] as const)));
    this.anchor = null;
    this.reconcileUploads = true;
    this.reload();
    // An earlier success message must not stay on screen behind the result of this action.
    this.feedbackRef?.dismiss();
    if (failures.length > 0) this.outcome.set({ action, summary: result.summary, failures });
    else if (action === 'trash' || action === 'restore' || action === 'delete') {
      this.feedbackRef = this.snackbar.open(
        this.resultText.transform(result.summary, 'done'),
        this.text.translate('toast.dismiss'),
        { duration: 5000, horizontalPosition: 'center', verticalPosition: FEEDBACK_POSITION },
      );
    } else if (undoable) this.moveFeedback(done);
    else {
      const { ok, unchanged } = result.summary;
      // Files that already were in the requested state are reported as that, never as changed by this action.
      const already = action === 'release' && unchanged > 0;
      const text = [
        ok > 0 || !already
          ? this.text.translate(done, { count: already ? ok : ok + unchanged })
          : '',
        already ? this.text.translate('media.bulk.alreadyReleased', { count: unchanged }) : '',
      ]
        .filter(part => part !== '')
        .join(' ');
      this.feedbackRef = this.snackbar.open(text, this.text.translate('toast.dismiss'), {
        duration: 5000,
        horizontalPosition: 'center',
        verticalPosition: FEEDBACK_POSITION,
      });
    }
  }
  private moveFeedback(key: string): void {
    this.feedbackRef = this.snackbar.open(
      this.text.translate(key),
      this.text.translate('media.undo'),
      { duration: 10000, horizontalPosition: 'center', verticalPosition: FEEDBACK_POSITION },
    );
    this.feedbackRef
      .onAction()
      .pipe(takeUntilDestroyed(this.destroy))
      .subscribe(() => {
        void this.undo();
      });
  }
  private options(values: readonly string[], prefix: string): { value: string; label: string }[] {
    this.lang();
    return values.map(value => ({
      value,
      label: this.text.translate(this.kindText(prefix + value)),
    }));
  }
  private feedback(key: string): void {
    this.feedbackRef = this.snackbar.open(
      this.text.translate(key),
      this.text.translate('toast.dismiss'),
      {
        duration: 5000,
        horizontalPosition: 'center',
        verticalPosition: FEEDBACK_POSITION,
      },
    );
  }
  private result<T>(source: Observable<T>): Promise<T> {
    return firstValueFrom(source.pipe(takeUntilDestroyed(this.destroy)));
  }
  private async run(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    const authorization = this.selectionAuthorization();
    this.busy.set(true);
    this.error.set('');
    try {
      await action();
    } catch (error: unknown) {
      if (this.destroy.destroyed || authorization !== this.selectionAuthorization()) return;
      this.error.set(mediaError(error, 'save'));
    } finally {
      this.busy.set(false);
    }
  }
}
