import { CdkDrag, type CdkDragEnd, CdkDragHandle, type CdkDragMove } from '@angular/cdk/drag-drop';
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
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { rxResource, takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { disabled, FormField, form } from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  AdminContentApi,
  AdminNavigationApi,
  type AdminNavigationEntry,
  CONTENT_MODEL_V4,
  type ContentItem,
  type ContentState,
  type ManagedPage,
  ModuleState,
  type NavigationChange,
  type NavigationRootRemoval,
  type AdminNavigation as NavigationState,
  PAGES_EDITOR,
  SiteApi,
  type StructureRoot,
  toApiError,
} from '@basic/api';
import {
  AccordionItem,
  ActionBar,
  ActionBarLink,
  AdminSaveRecovery,
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Dialog,
  DragHandle,
  EmptyState,
  FormFieldWrapper,
  Input,
  MenuButton,
  Navigation,
  Pagination,
  RefusalNotice,
  Select,
  type SelectOption,
  Skeleton,
  Tab,
  Tabs,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { RootLabelDialog, rootLabelsModel } from '@basic/contexts/content/admin/structure';
import { type MediaAsset, MediaPicker } from '@basic/contexts/media';
import {
  AdminHint,
  confirmPagePaths,
  type LeaveConfirmation,
  PagePathConfirmation,
} from '@basic/features/admin-layout';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import {
  DEFAULT_LOCALE,
  editorLanguage,
  isLocale,
  LANGUAGE_NAMES,
  type Locale,
  SUPPORTED_LOCALES,
} from '@basic/i18n';
import { navigationLinks } from '@basic/templates';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { catchError, EMPTY, expand, firstValueFrom, map, type Observable, of, reduce } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { documentAddress, documentLinks } from '../document-link';
import { PageCreateDialog } from '../page-list/page-create-dialog/page-create-dialog';

import {
  type NavigationDrop,
  navigationChange,
  navigationDescendants,
  navigationDrop,
  navigationModel,
  navigationName,
  navigationTree,
  navigationWorkingEntries,
} from './navigation-data';
import {
  convertedKind,
  groupAddress,
  newContentDraft,
  type PagesModel,
  pagesModel,
} from './pages-data';

/** The content list covers at most 5000 items (100 per page); the row states never ask for more pages. */
const MAX_STATE_PAGES = 50;

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-admin-navigation',
  host: { '(window:beforeunload)': 'unload($event)' },
  imports: [
    AdminPageActions,
    AdminSaveRecovery,
    PageCreateDialog,
    AccordionItem,
    ActionBar,
    ActionBarLink,
    Alert,
    AdminHint,
    PagePathConfirmation,
    Badge,
    Button,
    Card,
    Checkbox,
    CdkDrag,
    CdkDragHandle,
    Dialog,
    DragHandle,
    RootLabelDialog,
    RouterLink,
    EmptyState,
    FormField,
    FormFieldWrapper,
    Input,
    MenuButton,
    MediaPicker,
    Navigation,
    NgTemplateOutlet,
    Pagination,
    Select,
    Skeleton,
    Tab,
    Tabs,
    TranslocoPipe,
  ],
  styleUrls: ['./navigation.scss', './navigation-workspace.scss'],
  templateUrl: './navigation.html',
})
export class AdminNavigation implements LeaveConfirmation {
  protected readonly saveFailure = new AdminSaveFailure();
  protected readonly contentV4 = inject(CONTENT_MODEL_V4, { optional: true }) ?? false;
  protected canStructureWrite(): boolean {
    return this.session.can(this.contentV4 ? 'structure.write' : 'navigation.write');
  }
  protected canStructureRead(): boolean {
    return this.session.can(this.contentV4 ? 'structure.read' : 'navigation.write');
  }
  private readonly pageCreation = viewChild(PageCreateDialog);
  protected async newPage(parentId: string | null = null): Promise<void> {
    if (!this.contentV4 || !this.session.can('page.write') || !(await this.canLeave())) return;
    await this.pageCreation()?.show(this.selectedRoot(), parentId ?? '');
  }

  protected readonly pagesMode = inject(PAGES_EDITOR, { optional: true }) ?? false;
  private readonly contentApi = inject(AdminContentApi);
  protected readonly controlsBusy = computed(() => this.busy());
  protected readonly pageKindSelection = signal('page');
  protected readonly contentModeSelection = signal('new');
  protected readonly pageModel = signal(pagesModel(null));
  private readonly pageBaseline = signal(JSON.stringify(this.pageModel()));
  protected readonly selectedPage = signal<ManagedPage | undefined>(undefined);
  protected readonly urlFeedback = signal(false);
  private readonly pathConfirmation = viewChild(PagePathConfirmation);
  protected readonly membershipConfirmation = signal(false);
  private membershipAnswer: ((value: boolean) => void) | null = null;
  private confirmMembershipRemoval = false;
  protected membershipDecision(value: boolean): void {
    this.membershipAnswer?.(value);
    this.membershipAnswer = null;
    this.membershipConfirmation.set(false);
  }
  protected readonly sharedContentCount = computed(
    () =>
      this.loaded
        .value()
        ?.pages?.filter(
          page => page.contentId !== null && page.contentId === this.selectedPage()?.contentId,
        ).length ?? 1,
  );
  protected readonly allPageOptions = computed(() =>
    (this.loaded.value()?.pages ?? [])
      .filter(
        page =>
          !page.trashed ||
          (this.contentV4 && this.model().type === 'managed' && this.model().value === page.id),
      )
      .map(page => {
        const label =
          page.labels[this.locale()] ??
          (this.contentV4
            ? page.labels[this.site()?.defaultLocale ?? DEFAULT_LOCALE]
            : undefined) ??
          Object.values(page.labels)[0] ??
          '';
        return {
          value: page.id,
          label: page.trashed ? label + ' ' + this.translate('admin.pages.memberTrash') : label,
          disabled: page.trashed === true,
        };
      }),
  );
  protected readonly pageOptions = computed(() =>
    (this.loaded.value()?.pages ?? [])
      .filter(page => page.kind === 'page' && page.contentTrashed !== true)
      .map(page => ({
        value: page.id,
        label: page.labels[this.locale()] ?? Object.values(page.labels)[0] ?? '',
      })),
  );
  private readonly chooserContext = computed(() =>
    JSON.stringify([
      this.editing() === undefined ? 'closed' : (this.editing()?.id ?? 'new'),
      this.selectedRoot(),
      this.session.me()?.id,
      this.session.can('blog.read'),
      this.pageModel().kind,
      this.pageModel().contentMode,
    ]),
  );
  protected readonly contentSearch = signal('');
  protected readonly contentPage = signal(1);
  private readonly chosenContent = signal<SelectOption | null>(null);
  private resetChooser(): void {
    this.contentSearch.set('');
    this.contentPage.set(1);
    this.chosenContent.set(null);
  }
  protected retainContent(id: string): void {
    this.chosenContent.set(this.contentOptions().find(option => option.value === id) ?? null);
  }
  protected searchContent(value: string): void {
    this.contentSearch.set(value);
    this.contentPage.set(1);
  }
  // A chosen id changes the form model, but must not restart its own data request.
  private readonly chooserActive = computed(
    () =>
      this.pagesMode &&
      !this.contentV4 &&
      this.session.can('blog.read') &&
      this.editing() !== undefined &&
      this.pageModel().kind === 'page' &&
      this.pageModel().contentMode === 'existing',
  );
  protected readonly contentChoices = rxResource({
    params: () =>
      this.chooserActive()
        ? {
            context: this.chooserContext(),
            search: this.contentSearch(),
            page: this.contentPage(),
            pageSize: 25,
            kind: 'page' as const,
          }
        : undefined,
    stream: ({ params }) => this.contentApi.list(params),
  });
  protected readonly contentOptions = computed(() => {
    const options = (this.contentChoices.hasValue() ? this.contentChoices.value().items : []).map(
      item => ({
        value: item.id,
        label: item.languages.find(row => row.locale === this.locale())?.title ?? item.title,
      }),
    );
    const chosen = this.chosenContent();
    return chosen && !options.some(option => option.value === chosen.value)
      ? [chosen, ...options]
      : options;
  });
  /**
   * The publication state of every Page's content, so the tree shows it without opening anything (AC3). Pages and
   * posts: a post placed below a listing is a Page of the tree too (issue 1796).
   */
  protected readonly contentStates = rxResource({
    params: () =>
      this.pagesMode && !this.contentV4 && this.session.can('blog.read') && this.loaded.hasValue()
        ? { version: this.version(), revision: this.loaded.value().revision }
        : undefined,
    stream: () =>
      this.contentApi.list({ pageSize: 100, sort: 'title', direction: 'asc' }).pipe(
        // Every further page of the list, so a large tree never shows "Content unknown" past the first 100 Pages.
        // The page counter is local and bounded: a wrong page number echoed by the server cannot loop forever.
        expand((list, index) =>
          index + 1 < Math.min(list.pages, MAX_STATE_PAGES)
            ? this.contentApi.list({
                pageSize: 100,
                sort: 'title',
                direction: 'asc',
                page: index + 2,
              })
            : EMPTY,
        ),
        reduce((all, list) => [...all, ...list.items], [] as readonly ContentItem[]),
        map(items => ({ items })),
        catchError(() => of(null)),
      ),
  });
  private readonly stateByContent = computed(
    () =>
      new Map<string, ContentState>(
        (this.contentStates.value()?.items ?? []).map(item => [item.id, item.publicationState]),
      ),
  );
  protected readonly contentModes = computed(() =>
    ['new', 'existing', 'copy', 'shared'].map(value => ({
      value,
      label: this.translate('admin.pages.mode.' + value),
    })),
  );
  protected readonly linkTypes = computed(() => [
    { value: 'managed', label: this.translate('admin.pages.existingPage') },
    ...(this.contentV4 && this.modules.active('blog') && this.session.can('blog.read')
      ? [{ value: 'category', label: this.translate('admin.navigation.category') }]
      : []),
    { value: 'page', label: this.translate('admin.pages.component') },
    { value: 'link', label: this.translate('admin.navigation.url') },
  ]);
  protected readonly pageKinds = computed(() =>
    (this.contentV4
      ? ['group', 'link', ...(this.selectedPage() ? ['page'] : [])]
      : ['page', ...(this.modules.active('blog') ? ['listing'] : []), 'link', 'group']
    ).map(value => ({
      value,
      label: this.translate('admin.pages.kind.' + value),
    })),
  );
  protected readonly groupModes = computed(() =>
    ['redirect_first_child', 'overview'].map(value => ({
      value,
      label: this.translate('admin.pages.group.modes.' + value),
    })),
  );
  protected readonly groupDepths = computed(() =>
    ['first_level', 'all_levels'].map(value => ({
      value,
      label: this.translate('admin.pages.group.depths.' + value),
    })),
  );
  /** Pages, Listings and Groups that use their name have a URL segment of their own. */
  protected hasSlug(): boolean {
    const model = this.pageModel();
    return (
      (!this.contentV4 && (model.kind === 'page' || model.kind === 'listing')) ||
      (model.kind === 'group' && model.useName)
    );
  }
  protected readonly listingKinds = computed(() =>
    ['blog', 'news'].map(value => ({
      value,
      label: this.translate('admin.pages.listing.' + value),
    })),
  );
  protected readonly pageFields = form(this.pageModel, path => {
    disabled(path, () => this.busy() || !this.canStructureWrite());
    disabled(
      path.contentId,
      () =>
        !this.session.can('blog.read') ||
        this.contentChoices.isLoading() ||
        !!this.contentChoices.error(),
    );
  });
  protected readonly urlProposal = rxResource({
    params: () => {
      if (
        !this.pagesMode ||
        (this.contentV4 && this.pageModel().kind !== 'group') ||
        this.editing() === undefined ||
        !(
          ['page', 'listing'].includes(this.pageModel().kind) ||
          (this.pageModel().kind === 'group' && this.pageModel().useName)
        )
      )
        return undefined;
      const labels = navigationChange(this.model(), this.revision).labels;
      if (Object.keys(labels).length === 0) return undefined;
      const slugs = Object.fromEntries(
        Object.keys(labels).map(locale => {
          const row = this.pageModel().slugs[locale as Locale] ?? { slug: '', automatic: true };
          return [locale, { slug: row.automatic ? '' : row.slug, automatic: row.automatic }];
        }),
      );
      return { labels, slugs, parentId: this.model().parentId || null, root: this.selectedRoot() };
    },
    stream: ({ params }) =>
      adminMutation(
        this.api.previewPage(params.labels, params.slugs, params.parentId, params.root),
        'outcome',
      ),
  });
  protected pageSlug(locale: Locale): string {
    const row = this.pageModel().slugs[locale] ?? { slug: '', automatic: true };
    return row.automatic
      ? ((this.urlProposal.hasValue() ? this.urlProposal.value().slugs[locale]?.slug : '') ?? '')
      : row.slug;
  }
  protected changeSlug(locale: Locale, slug: string): void {
    this.pageModel.update(model => ({
      ...model,
      slugs: { ...model.slugs, [locale]: { slug, automatic: false } },
    }));
  }
  protected restoreSlug(locale: Locale): void {
    this.pageModel.update(model => ({
      ...model,
      slugs: { ...model.slugs, [locale]: { slug: '', automatic: true } },
    }));
  }
  protected async changePageKind(kind: string): Promise<void> {
    const previous = this.pageModel().kind;
    this.pageKindSelection.set(kind);
    if (
      !['page', 'listing', 'group', 'link'].includes(kind) ||
      this.controlsBusy() ||
      !this.canStructureWrite()
    ) {
      this.pageKindSelection.set(previous);
      return;
    }
    let confirmed = false;
    if (
      kind !== this.selectedPage()?.kind &&
      ((this.selectedPage()?.members.length ?? 0) > 0 ||
        (this.selectedPage() !== undefined &&
          this.loaded
            .value()
            ?.pages?.some(page => page.members.includes(this.selectedPage()?.id ?? '')))) &&
      previous !== kind
    ) {
      this.membershipConfirmation.set(true);
      confirmed = await new Promise<boolean>(resolve => {
        this.membershipAnswer = resolve;
      });
      if (!confirmed || this.destroy.destroyed) {
        this.pageKindSelection.set(previous);
        return;
      }
    }
    this.confirmMembershipRemoval = confirmed;
    this.pageModel.update(model =>
      convertedKind(model, kind as PagesModel['kind'], this.editing() ?? null),
    );
    if (kind === 'link' && previous !== 'link')
      this.model.update(model => ({ ...model, type: 'managed', value: '', newTab: false }));
  }
  protected changeContentMode(mode: string): void {
    const previous = this.pageModel().contentMode;
    this.contentModeSelection.set(mode);
    if (!['new', 'existing', 'copy', 'shared'].includes(mode) || this.controlsBusy()) {
      this.contentModeSelection.set(previous);
      return;
    }
    this.pageModel.update(model => ({
      ...model,
      contentMode: mode as PagesModel['contentMode'],
      ...(mode !== previous ? { contentId: this.selectedPage()?.contentId ?? '' } : {}),
    }));
    if (mode !== previous) this.resetChooser();
  }
  protected toggleMember(id: string): void {
    this.pageModel.update(model => ({
      ...model,
      members: model.members.includes(id)
        ? model.members.filter(value => value !== id)
        : [...model.members, id],
    }));
  }
  private confirmed<T>(work: (confirm: boolean) => Promise<T>): Promise<T> {
    return confirmPagePaths(
      work,
      paths => this.pathConfirmation()?.confirm(paths) ?? Promise.resolve(false),
      this.pagesMode,
    );
  }
  private readonly api = inject(AdminNavigationApi);
  private readonly refusal = inject(RefusalNotice);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly queryParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  protected readonly showTrash = computed(() => this.queryParams()?.get('trash') === '1');
  protected readonly selectedRoot = signal(
    this.route.snapshot.queryParamMap?.get('root') ?? 'nav:main',
  );
  protected readonly rootSelection = signal(this.selectedRoot());
  protected readonly roots = rxResource({
    params: () => (this.canStructureRead() ? true : undefined),
    stream: () => this.api.roots(),
  });
  protected readonly rootOptions = computed(() =>
    (this.roots.value()?.items ?? []).map(root => ({
      value: root.key,
      label: this.rootName(root),
    })),
  );
  protected readonly currentRoot = computed(() =>
    this.roots.value()?.items.find(root => root.key === this.selectedRoot()),
  );
  protected readonly rootEditing = signal<StructureRoot | null | undefined>(undefined);
  protected readonly rootModel = signal(rootLabelsModel());
  private readonly rootBaseline = signal(JSON.stringify(this.rootModel()));
  private rootRevision = 0;
  protected readonly rootConflict = signal(false);
  protected readonly rootHasPages = computed(
    () =>
      this.contentV4 &&
      (this.notice() === 'admin.pages.pageAttached' ||
        this.entries().some(entry => this.pageOf(entry)?.ownerId === entry.id)),
  );
  protected readonly rootRemoval = signal<NavigationRootRemoval | null>(null);
  protected readonly rootAcknowledged = signal(false);

  private readonly destroy = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly text = inject(TranslocoService);
  private readonly language = toSignal(this.text.langChanges$);
  private readonly site = toSignal(
    inject(SiteApi)
      .get()
      .pipe(catchError(() => of(null))),
  );
  private answerLeave: ((answer: boolean) => void) | null = null;
  private readonly version = signal(0);
  private selectRequested = this.route.snapshot.queryParamMap?.get('select') ?? null;
  protected readonly modules = inject(ModuleState);
  protected readonly session = inject(AdminSession);
  protected readonly loaded = rxResource({
    params: () =>
      this.canStructureRead() ? { version: this.version(), root: this.selectedRoot() } : undefined,
    stream: () =>
      this.requestRoot() === undefined ? this.api.get() : this.api.get(this.requestRoot()),
  });
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** The address a route collision names, for the message `admin.pages.routeConflict`. */
  protected readonly errorPath = signal('');
  protected readonly errorLanguage = signal('');
  protected readonly notice = signal('');
  protected readonly query = signal('');
  protected readonly draggedId = signal<string | null>(null);
  protected readonly dropTarget = signal<NavigationDrop | null>(null);
  protected readonly editing = signal<AdminNavigationEntry | null | undefined>(undefined);
  protected readonly model = signal(navigationModel(null));
  protected readonly picker = signal(false);
  protected readonly canMedia = computed(() => this.session.can('media.read'));
  protected readonly mediaPermissions = computed(() => [...this.session.permissions()]);
  protected readonly documents = documentLinks(
    () => [
      ...this.shownEntries()
        .filter(entry => entry.target.type === 'link')
        .map(entry => entry.target.value),
      ...(this.editing() !== undefined &&
      this.model().type === 'link' &&
      (!this.pagesMode || this.pageModel().kind === 'link')
        ? [this.model().value.trim()]
        : []),
    ],
    this.canMedia,
    () => this.locale(),
  );
  protected readonly documentError = signal('');
  protected changeAddress(value: string): void {
    this.documentError.set('');
    this.model.update(model => ({ ...model, value }));
  }
  protected picked(asset: MediaAsset): void {
    if (
      !this.picker() ||
      !this.canMedia() ||
      !this.canStructureWrite() ||
      this.controlsBusy() ||
      this.model().type !== 'link'
    )
      return;
    const value = documentAddress(asset);
    if (!value) return;
    this.model.update(model => ({ ...model, value, newTab: false }));
    this.documentError.set('');
    this.documents.selected(asset);
  }
  private readonly baseline = signal(JSON.stringify(this.model()));
  private revision = 0;
  protected readonly dirty = computed(
    () =>
      this.editing() !== undefined &&
      (JSON.stringify(this.model()) !== this.baseline() ||
        (this.pagesMode && JSON.stringify(this.pageModel()) !== this.pageBaseline())),
  );
  protected readonly workspaceDirty = computed(() => this.dirty());
  protected readonly deleting = signal<{ entry: AdminNavigationEntry; revision: number } | null>(
    null,
  );
  protected readonly leaving = signal(false);
  protected readonly selectedLanguage = signal(0);
  /** Open for a new entry, closed for an existing one; kept across language switches and saves. */
  protected readonly identityOpen = signal(false);
  protected readonly positionOpen = signal(false);

  protected readonly currentContentLocale = computed(
    () => this.languages[this.selectedLanguage()]?.locale ?? DEFAULT_LOCALE,
  );
  protected readonly previewLocale = signal<string>(this.locale());
  protected readonly languages = SUPPORTED_LOCALES.map(locale => ({
    locale,
    name: LANGUAGE_NAMES[locale],
  }));
  protected readonly localeOptions = this.languages.map(row => ({
    value: row.locale,
    label: row.name,
  }));
  protected readonly fields = form(this.model, path => {
    disabled(path, () => this.busy() || !this.canStructureWrite());
  });
  protected readonly entries = computed(() => this.loaded.value()?.items ?? []);
  private readonly workingEntries = computed(() => navigationWorkingEntries(this.entries()));
  protected readonly hiddenTrashCount = computed(() =>
    this.showTrash() ? 0 : this.entries().length - this.workingEntries().length,
  );
  /** What the tree lists: moving is measured against these rows, never against hidden trash siblings. */
  private readonly shownEntries = computed(() =>
    this.showTrash() ? this.entries() : this.workingEntries(),
  );
  protected readonly tree = computed(() =>
    navigationTree(this.shownEntries(), this.query(), entry =>
      this.contentV4 && entry.target.type === 'managed'
        ? Object.values(this.pageOf(entry)?.labels ?? {}).join(' ')
        : '',
    ),
  );
  protected readonly preview = computed(() =>
    navigationLinks(
      this.loaded.value()?.preview ?? [],
      this.previewLanguage(),
      this.site()?.defaultLocale ?? DEFAULT_LOCALE,
      '',
    ),
  );
  protected readonly externalTarget = computed(
    () =>
      (!this.pagesMode || this.pageModel().kind === 'link') &&
      this.model().type === 'link' &&
      /^https:\/\//i.test(this.model().value),
  );
  protected readonly blocked = computed(
    () => this.busy() || this.editing() !== undefined || !this.canStructureWrite(),
  );
  protected readonly deleteBlocked = computed(
    () =>
      this.controlsBusy() ||
      !this.canStructureWrite() ||
      (this.pagesMode ? this.workspaceDirty() : this.editing() !== undefined),
  );
  protected readonly parentOptions = computed(() => {
    const excluded = this.editing()?.id;
    const ids =
      excluded === undefined ? new Set<string>() : navigationDescendants(this.entries(), excluded);
    return [
      { value: '', label: this.translate('admin.navigation.root') },
      ...this.entries()
        .filter(entry => !ids.has(entry.id))
        .map(entry => ({ value: entry.id, label: this.pathName(entry) })),
    ];
  });
  protected readonly types = computed(() =>
    ['page', 'category', 'link'].map(value => ({
      value,
      label: this.translate(`admin.navigation.${value}`),
    })),
  );
  protected readonly targets = computed(() =>
    this.model().type === 'category'
      ? (this.loaded.value()?.categories ?? []).map(entry => ({
          value: entry.id,
          label:
            entry.labels[this.locale()] ??
            entry.labels[this.site()?.defaultLocale ?? DEFAULT_LOCALE] ??
            Object.values(entry.labels)[0] ??
            '',
        }))
      : this.pageTargets(),
  );
  protected readonly pageTargets = computed(() =>
    (this.pagesMode
      ? ['', 'contact', 'legal-notice', 'privacy', 'terms']
      : ['', 'blog', 'contact', 'legal-notice', 'privacy', 'terms']
    ).map(value => ({
      value,
      label: this.translate(
        value === 'blog'
          ? 'blog.title'
          : `shell.${value === '' ? 'home' : value === 'legal-notice' ? 'legalNotice' : value}`,
      ),
    })),
  );

  protected rootName(root: StructureRoot): string {
    return root.labels[this.locale()] ?? root.labels.en ?? Object.values(root.labels)[0] ?? '';
  }
  protected changeTrash(show: boolean): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { trash: show ? '1' : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
  protected rootMovable(direction: -1 | 1): boolean {
    const rows = this.roots.value()?.items ?? [],
      index = rows.findIndex(root => root.key === this.selectedRoot());
    return index >= 0 && rows[index + direction] !== undefined;
  }
  private requestRoot(): string | undefined {
    return this.selectedRoot() === 'nav:main' ? undefined : this.selectedRoot();
  }
  protected async changeRoot(key: string): Promise<void> {
    this.rootSelection.set(key);
    if (key === this.selectedRoot() || !(await this.canLeave()) || this.destroy.destroyed) {
      this.rootSelection.set(this.selectedRoot());
      return;
    }
    this.editing.set(undefined);
    this.query.set('');
    this.selectRoot(key);
  }
  private selectRoot(key: string): void {
    this.selectedRoot.set(key);
    this.rootSelection.set(key);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { root: key === 'nav:main' ? null : key },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    setTimeout(() => this.host.querySelector<HTMLSelectElement>('.root-selector select')?.focus());
  }
  protected async editRoot(root: StructureRoot | null): Promise<void> {
    if (!this.canStructureWrite() || !this.roots.hasValue() || !(await this.canLeave())) return;
    this.editing.set(undefined);
    this.rootRevision = this.roots.value().revision;
    this.rootConflict.set(false);
    this.rootModel.set(rootLabelsModel(root?.labels));
    this.rootBaseline.set(JSON.stringify(this.rootModel()));
    this.rootEditing.set(root);
  }
  protected closeRoot(): void {
    if (!this.busy()) this.rootEditing.set(undefined);
  }
  protected async saveRoot(event: Event): Promise<void> {
    event.preventDefault();
    if (
      this.busy() ||
      this.rootConflict() ||
      this.rootEditing() === undefined ||
      !this.canStructureWrite()
    )
      return;
    this.begin();
    const labels = Object.fromEntries(
      Object.entries(this.rootModel())
        .filter(([, value]) => value.trim() !== '')
        .map(([key, value]) => [key, value.trim()]),
    );
    if (!Object.keys(labels).length || Object.values(labels).some(value => value.length > 120)) {
      this.error.set('admin.blog.roots.invalid');
      return;
    }
    const before = this.roots.value()?.items.map(root => root.key) ?? [];
    await this.run(
      async () => {
        try {
          const catalog = await this.request(
            adminMutation(
              this.api.saveRoot(this.rootEditing()?.key ?? null, this.rootRevision, labels),
              { failure: this.saveFailure, retry: () => this.saveRoot(new Event('submit')) },
            ),
          );
          const key =
            this.rootEditing()?.key ?? catalog.items.find(root => !before.includes(root.key))?.key;
          this.rootEditing.set(undefined);
          this.roots.reload();
          if (key !== undefined) this.selectRoot(key);
          this.notice.set('admin.blog.roots.saved');
        } catch (error: unknown) {
          if (toApiError(error).status === 409) {
            this.rootConflict.set(true);
            this.roots.reload();
          }
          throw error;
        }
      },
      () => this.saveRoot(new Event('submit')),
    );
  }
  protected async reloadRoots(): Promise<void> {
    if (this.busy()) return;
    await this.run(async () => {
      const catalog = await this.request(this.api.roots());
      this.rootRevision = catalog.revision;
      this.rootConflict.set(false);
      if (!catalog.items.some(root => root.key === this.selectedRoot())) {
        this.rootEditing.set(undefined);
        this.editing.set(undefined);
        this.selectRoot('nav:main');
      }
      this.roots.reload();
    });
  }
  protected async moveRoot(direction: -1 | 1): Promise<void> {
    if (!this.canStructureWrite() || !this.rootMovable(direction) || !(await this.canLeave()))
      return;
    const catalog = this.roots.value();
    if (catalog === undefined) return;
    const keys = catalog.items.map(root => root.key),
      index = keys.indexOf(this.selectedRoot()),
      other = keys[index + direction];
    if (other === undefined) return;
    keys[index + direction] = this.selectedRoot();
    keys[index] = other;
    await this.run(async () => {
      try {
        await this.request(adminMutation(this.api.reorderRoots(catalog.revision, keys), 'outcome'));
        this.roots.reload();
        this.notice.set('admin.blog.roots.saved');
      } catch (error: unknown) {
        this.roots.reload();
        throw error;
      }
    });
  }
  protected async prepareRootRemoval(): Promise<void> {
    if (!this.canStructureWrite() || !(await this.canLeave())) return;
    this.editing.set(undefined);
    await this.run(async () => {
      this.rootRemoval.set(await this.request(this.api.rootRemoval(this.selectedRoot())));
      this.rootAcknowledged.set(false);
    });
  }
  protected async removeRoot(): Promise<void> {
    const preview = this.rootRemoval();
    if (
      preview === null ||
      this.rootHasPages() ||
      this.busy() ||
      !this.rootAcknowledged() ||
      !this.canStructureWrite()
    )
      return;
    await this.run(async () => {
      try {
        await this.request(adminMutation(this.api.removeRoot(preview), 'outcome'));
        this.rootRemoval.set(null);
        this.roots.reload();
        if (preview.mode === 'delete') this.selectRoot('nav:main');
        this.loaded.reload();
        this.notice.set('admin.navigation.roots.removed');
      } catch (error: unknown) {
        const problem = toApiError(error);
        if (problem.status === 409) {
          if (problem.violations.some(row => row.code === 'page_attached')) {
            this.rootAcknowledged.set(false);
            this.notice.set('admin.pages.pageAttached');
            return;
          }
          this.rootRemoval.set(await this.request(this.api.rootRemoval(preview.key)));
          this.rootAcknowledged.set(false);
          this.roots.reload();
          this.notice.set('admin.navigation.roots.changed');
          return;
        }
        throw error;
      }
    });
  }

  constructor() {
    effect(() => {
      this.chooserContext();
      untracked(() => {
        this.resetChooser();
        if (this.pageModel().contentMode === 'existing') this.pageFields.contentId().value.set('');
      });
    });
    // "Show in structure" from the Content list opens the entry in the slim inspector
    effect(() => {
      const id = this.selectRequested;
      if (!this.loaded.hasValue() || id === null) return;
      const state = this.loaded.value();
      this.selectRequested = null;
      const entry = state.items.find(row => row.id === id);
      if (entry !== undefined) void this.edit(entry);
    });
  }
  public canLeave(): boolean | Promise<boolean> {
    if (
      this.busy() ||
      this.deleting() !== null ||
      this.rootEditing() !== undefined ||
      this.rootRemoval() !== null
    )
      return false;
    if (!this.dirty()) return true;
    this.leaving.set(true);
    return new Promise(resolve => {
      this.answerLeave = resolve;
    });
  }
  protected answer(value: boolean): void {
    this.answerLeave?.(value);
    this.answerLeave = null;
    this.leaving.set(false);
  }
  protected unload(event: BeforeUnloadEvent): void {
    if (
      this.dirty() ||
      this.busy() ||
      (this.rootEditing() !== undefined && JSON.stringify(this.rootModel()) !== this.rootBaseline())
    )
      event.preventDefault();
  }
  protected async edit(entry: AdminNavigationEntry | null): Promise<void> {
    if (!this.canStructureRead() || !(await this.canLeave()) || this.destroy.destroyed) return;
    if (entry === null && !this.canStructureWrite()) return;
    this.editing.set(entry);
    this.identityOpen.set(entry === null);
    this.positionOpen.set(entry === null);
    this.documentError.set('');
    this.model.set(navigationModel(entry));
    const page = this.loaded.value()?.pages?.find(row => row.ownerId === entry?.id);
    this.selectedPage.set(page);
    this.confirmMembershipRemoval = false;
    this.pageModel.set(pagesModel(entry, page));
    if (this.contentV4 && entry === null)
      this.pageModel.update(model => ({ ...model, kind: 'group' }));
    this.pageKindSelection.set(this.pageModel().kind);
    this.contentModeSelection.set(this.pageModel().contentMode);
    this.pageBaseline.set(JSON.stringify(this.pageModel()));
    this.baseline.set(JSON.stringify(this.model()));
    this.resetChooser();
    this.revision = this.loaded.value()?.revision ?? 0;
    this.fields().reset();
    this.urlFeedback.set(false);
    this.selectedLanguage.set(editorLanguage());
    this.error.set('');
    setTimeout(() => this.host.querySelector<HTMLInputElement>('.entry-form input')?.focus());
  }
  protected async cancel(): Promise<void> {
    if (await this.canLeave()) this.editing.set(undefined);
  }
  protected changeType(value: string): void {
    this.model.update(model => ({ ...model, type: value, value: '', newTab: false }));
  }
  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.pagesMode && !this.contentV4) {
      await this.savePage();
      return;
    }
    if (this.editing() === undefined || this.busy() || !this.canStructureWrite()) return;
    this.begin();
    const base = navigationChange(this.model(), this.revision);
    const kind = this.pageModel().kind;
    const change: NavigationChange = this.contentV4
      ? {
          ...base,
          kind,
          routesRevision: this.loaded.value()?.routesRevision ?? '',
          target: {
            type:
              kind === 'group'
                ? 'group'
                : kind === 'page'
                  ? 'managed'
                  : this.model().type === 'managed'
                    ? 'managed'
                    : base.target.type,
            value: kind === 'group' ? '' : this.model().value.trim(),
          },
          ...(kind === 'group'
            ? { address: groupAddress(this.pageModel(), Object.keys(base.labels)) }
            : {}),
        }
      : base;
    const inheritsTitle =
      this.contentV4 &&
      (kind === 'page' || kind === 'link') &&
      ['managed', 'category'].includes(change.target.type);
    if (inheritsTitle ? !change.target.value : Object.keys(change.labels).length === 0) {
      this.error.set(inheritsTitle ? 'admin.pages.missingDestination' : 'admin.navigation.invalid');
      return;
    }
    await this.run(
      async () => {
        const write = (confirmed: boolean): Promise<NavigationState> => {
          const payload = this.contentV4 ? { ...change, confirmPaths: confirmed } : change;
          return this.request(
            this.requestRoot() === undefined
              ? adminMutation(this.api.save(this.editing()?.id ?? null, payload), {
                  failure: this.saveFailure,
                  retry: () => this.save(new Event('submit')),
                })
              : adminMutation(
                  this.api.save(this.editing()?.id ?? null, payload, this.requestRoot()),
                  { failure: this.saveFailure, retry: () => this.save(new Event('submit')) },
                ),
          );
        };
        this.loaded.set(await (this.contentV4 ? this.confirmed(write) : write(false)));
        this.editing.set(undefined);
        this.notice.set(this.pagesMode ? 'admin.pages.saved' : 'admin.navigation.saved');
      },
      () => this.save(new Event('submit')),
    );
  }
  private async persistPage(): Promise<NavigationState> {
    const model = this.pageModel();
    const base = navigationChange(this.model(), this.revision);
    const selected = this.selectedPage();
    const slugs = Object.fromEntries(
      Object.keys(base.labels).map(locale => [
        locale,
        model.slugs[locale as Locale] ?? { slug: '', automatic: true },
      ]),
    );
    // a new Page without existing content starts with a draft titled after its name; the text is written in Content
    const content =
      model.kind === 'page' && selected === undefined && model.contentMode === 'new'
        ? newContentDraft(
            base.labels,
            this.host.ownerDocument.defaultView?.crypto.randomUUID() ?? '',
          )
        : undefined;
    const change: NavigationChange = {
      ...base,
      kind: model.kind,
      ...(model.kind === 'group' ? { address: groupAddress(model, Object.keys(base.labels)) } : {}),
      confirmMembershipRemoval: this.confirmMembershipRemoval,
      newTab: model.kind === 'link' && base.newTab,
      routesRevision: this.loaded.value()?.routesRevision ?? '',
      ...(content === undefined ? {} : { content }),
      page: {
        ...(selected === undefined ? {} : { id: selected.id, version: selected.version }),
        slugs,
        members: model.members,
        listing: model.listing,
        includeSubListings: model.includeSubListings,
        published: model.published,
        contentMode: model.contentMode,
        ...(model.sourcePageId ? { sourcePageId: model.sourcePageId } : {}),
        ...(model.contentId ? { contentId: model.contentId } : {}),
      },
      target:
        model.kind === 'group'
          ? { type: 'group', value: '' }
          : {
              type:
                this.model().type === 'managed'
                  ? 'managed'
                  : this.model().type === 'link'
                    ? 'link'
                    : 'page',
              value: this.model().value,
            },
    };
    let state: NavigationState;
    try {
      state = await this.confirmed(confirm =>
        this.request(
          adminMutation(
            this.api.save(
              this.editing()?.id ?? null,
              { ...change, confirmPaths: confirm },
              this.requestRoot(),
            ),
            { failure: this.saveFailure, retry: () => this.save(new Event('submit')) },
          ),
        ),
      );
    } catch (error: unknown) {
      const problem = toApiError(error);
      this.urlFeedback.set(
        problem.pageRoute === 'route_collision' || problem.pageRoute === 'reserved_route',
      );
      if (this.urlFeedback()) this.error.set('admin.pages.invalidUrl');
      if (problem.routeConflict !== undefined) {
        this.errorPath.set(problem.routeConflict.path);
        this.error.set('admin.pages.routeConflict');
      }
      if (problem.status === 409) this.error.set('admin.navigation.conflict');
      throw error;
    }
    this.urlFeedback.set(false);
    this.loaded.set(state);
    const entry = state.items.find(row => row.id === state.selectedId);
    if (entry === undefined) throw new Error('Saved placement is missing');
    this.editing.set(entry);
    this.documentError.set('');
    this.model.set(navigationModel(entry));
    this.baseline.set(JSON.stringify(this.model()));
    const page = state.pages?.find(row => row.ownerId === entry.id);
    this.selectedPage.set(page);
    this.confirmMembershipRemoval = false;
    this.pageModel.set(pagesModel(entry, page));
    this.pageKindSelection.set(this.pageModel().kind);
    this.contentModeSelection.set(this.pageModel().contentMode);
    this.pageBaseline.set(JSON.stringify(this.pageModel()));
    this.revision = state.revision;
    this.notice.set(this.pagesMode ? 'admin.pages.saved' : 'admin.navigation.saved');
    return state;
  }
  private async savePage(): Promise<void> {
    if (this.busy() || this.editing() === undefined || !this.canStructureWrite()) return;
    this.begin();
    if (!Object.values(this.model().labels).some(value => value.trim())) {
      this.error.set('admin.navigation.invalid');
      return;
    }
    await this.run(
      async () => {
        await this.persistPage();
      },
      () => this.savePage(),
    );
  }
  protected async reload(): Promise<void> {
    const selectedId = this.editing()?.id;
    if (this.pagesMode) {
      if (!(await this.canLeave()) || this.destroy.destroyed) return;
      this.editing.set(undefined);
    }
    await this.run(async () => {
      const state = await this.request(
        this.requestRoot() === undefined ? this.api.get() : this.api.get(this.requestRoot()),
      );
      this.loaded.set(state);
      this.revision = state.revision;
      this.deleting.set(null);
      this.notice.set(this.pagesMode ? 'admin.pages.reloaded' : 'admin.navigation.reloaded');
    });
    if (this.pagesMode && selectedId && this.loaded.hasValue() && !this.error()) {
      const entry = this.loaded.value().items.find(row => row.id === selectedId);
      if (entry) await this.edit(entry);
    }
  }
  protected movable(entry: AdminNavigationEntry, direction: -1 | 1): boolean {
    const siblings = this.shownEntries().filter(row => row.parentId === entry.parentId);
    return siblings[siblings.findIndex(row => row.id === entry.id) + direction] !== undefined;
  }
  protected async move(entry: AdminNavigationEntry, direction: -1 | 1): Promise<void> {
    const siblings = this.shownEntries().filter(row => row.parentId === entry.parentId);
    const index = siblings.findIndex(row => row.id === entry.id);
    if (!this.movable(entry, direction)) return;
    // Down: before whatever follows the neighbour in the full list, so hidden entries stay behind their neighbour.
    const all = this.entries().filter(row => row.parentId === entry.parentId);
    const neighbour = siblings[index + direction];
    const before =
      direction === -1
        ? (neighbour?.id ?? null)
        : (all[all.findIndex(row => row.id === neighbour?.id) + 1]?.id ?? null);
    const row = Array.from(this.host.querySelectorAll<HTMLElement>('.entry-row')).find(
      item => item.dataset['navigationId'] === entry.id,
    );
    const trigger = row?.querySelector<HTMLButtonElement>('bx-menu-button .trigger');
    const restoreFocus = row?.contains(this.host.ownerDocument.activeElement) ?? false;
    await this.moveTo(entry, entry.parentId, before);
    if (restoreFocus && !this.destroy.destroyed) {
      afterNextRender(
        () => {
          const active = this.host.ownerDocument.activeElement;
          if (
            trigger?.isConnected &&
            (active === this.host.ownerDocument.body || active === trigger)
          )
            trigger.focus();
        },
        { injector: this.injector },
      );
    }
  }
  protected startDrag(entry: AdminNavigationEntry): void {
    this.draggedId.set(entry.id);
    this.dropTarget.set(null);
  }
  protected trackDrag(event: CdkDragMove<AdminNavigationEntry>): void {
    const pointer = 'touches' in event.event ? event.event.touches.item(0) : event.event;
    if (pointer === null) return;
    const rows = this.host.querySelectorAll<HTMLElement>('.entry-row[data-navigation-id]');
    let target: NavigationDrop | null = null;
    for (const row of rows) {
      const id = row.dataset['navigationId'];
      if (id === undefined || id === event.source.data.id) continue;
      const box = row.getBoundingClientRect();
      if (
        pointer.clientX < box.left ||
        pointer.clientX > box.right ||
        pointer.clientY < box.top ||
        pointer.clientY > box.bottom
      )
        continue;
      const position = (pointer.clientY - box.top) / box.height;
      target = navigationDrop(
        this.entries(),
        event.source.data.id,
        id,
        position < 0.25 ? 'before' : position > 0.75 ? 'after' : 'inside',
      );
      break;
    }
    this.dropTarget.set(target);
  }
  protected async endDrag(event: CdkDragEnd<AdminNavigationEntry>): Promise<void> {
    const target = this.dropTarget();
    event.source.reset();
    this.draggedId.set(null);
    this.dropTarget.set(null);
    if (target !== null) await this.moveTo(event.source.data, target.parentId, target.beforeId);
  }
  protected dragNotice(): string {
    const target = this.dropTarget();
    const anchor = this.entries().find(entry => entry.id === target?.anchorId);
    return target === null || anchor === undefined
      ? ''
      : this.text.translate<string>(
          `admin.navigation.drop${target.zone === 'inside' ? 'Inside' : target.zone === 'before' ? 'Before' : 'After'}`,
          { name: this.name(anchor) },
        );
  }
  private async moveTo(
    entry: AdminNavigationEntry,
    parentId: string | null,
    beforeId: string | null,
  ): Promise<void> {
    if (this.blocked() || this.loaded.isLoading()) return;
    await this.run(async () => {
      const state = this.pagesMode
        ? await this.confirmed(confirm =>
            this.request(
              adminMutation(
                this.api.move(
                  entry.id,
                  this.loaded.value()?.revision ?? 0,
                  parentId,
                  beforeId,
                  this.requestRoot(),
                  {
                    routesRevision: this.loaded.value()?.routesRevision ?? '',
                    confirmPaths: confirm,
                  },
                ),
                'outcome',
              ),
            ),
          )
        : await this.request(
            this.requestRoot() === undefined
              ? adminMutation(
                  this.api.move(entry.id, this.loaded.value()?.revision ?? 0, parentId, beforeId),
                  'outcome',
                )
              : adminMutation(
                  this.api.move(
                    entry.id,
                    this.loaded.value()?.revision ?? 0,
                    parentId,
                    beforeId,
                    this.requestRoot(),
                  ),
                  'outcome',
                ),
          );
      this.loaded.set(state);
      this.notice.set(this.pagesMode ? 'admin.pages.saved' : 'admin.navigation.saved');
    });
  }
  protected prepareDelete(entry: AdminNavigationEntry): void {
    if (!this.deleteBlocked())
      this.deleting.set({ entry, revision: this.loaded.value()?.revision ?? 0 });
  }
  protected async remove(): Promise<void> {
    const state = this.deleting();
    if (state === null || this.busy() || !this.canStructureWrite()) return;
    await this.run(async () => {
      if (this.pagesMode)
        await this.confirmed(confirm =>
          this.request(
            adminMutation(
              this.api.remove(state.entry.id, state.revision, this.requestRoot(), {
                routesRevision: this.loaded.value()?.routesRevision ?? '',
                confirmPaths: confirm,
              }),
              'outcome',
            ),
          ),
        );
      else
        await this.request(
          this.requestRoot() === undefined
            ? adminMutation(this.api.remove(state.entry.id, state.revision), 'outcome')
            : adminMutation(
                this.api.remove(state.entry.id, state.revision, this.requestRoot()),
                'outcome',
              ),
        );
      this.deleting.set(null);
      if (this.editing()?.id === state.entry.id) {
        this.editing.set(undefined);
        this.selectedPage.set(undefined);
      }
      this.version.update(value => value + 1);
      this.notice.set('admin.navigation.removed');
    });
  }
  protected targetName(entry: AdminNavigationEntry): string {
    if (this.pagesMode && entry.target.type === 'group')
      return this.translate('admin.pages.kind.group');
    if (this.pagesMode && entry.target.type === 'managed') {
      if (this.contentV4 && entry.listingOwner) return this.translate('admin.page.type.listing');
      if (this.contentV4)
        return this.translate(
          this.pageOf(entry)?.ownerId === entry.id
            ? 'admin.pages.kind.page'
            : 'admin.pages.kind.link',
        );
      const page = this.loaded.value()?.pages?.find(row => row.id === entry.target.value);
      return page?.paths[this.locale()] ?? this.translate('admin.pages.kind.page');
    }
    if (entry.target.type === 'page')
      return (
        this.pageTargets().find(option => option.value === entry.target.value)?.label ??
        entry.target.value
      );
    if (entry.target.type === 'link') return this.documents.display(entry.target.value);
    if (entry.target.type !== 'category') return entry.target.value;
    const category = this.loaded.value()?.categories.find(item => item.id === entry.target.value);
    if (category === undefined) return this.translate('admin.navigation.missingCategory');
    const name =
      category.labels[this.locale()] ??
      category.labels[this.site()?.defaultLocale ?? DEFAULT_LOCALE] ??
      Object.values(category.labels)[0] ??
      '';
    return `${this.translate('admin.navigation.category')}: ${name}`;
  }
  /** What the tree row shows about an entry's state: a Page follows its content, a Listing its own switch. */
  protected rowState(entry: AdminNavigationEntry): {
    readonly tone: 'success' | 'warning' | 'info' | 'neutral';
    readonly key: string;
  } {
    const page = this.pageOf(entry);
    if (this.contentV4 && (entry.listingTrashed || page?.trashed))
      return { tone: 'neutral', key: 'admin.trash.label' };
    if (this.contentV4 && entry.listingOwner && !page)
      return {
        tone: 'neutral',
        key: entry.visible ? 'admin.navigation.visible' : 'admin.navigation.hidden',
      };
    if (this.contentV4 && page)
      return page.published
        ? { tone: 'success', key: 'admin.blog.published' }
        : { tone: 'warning', key: 'admin.blog.draft' };
    if (
      this.session.can('blog.read') &&
      (entry.contentTrashed === true || page?.contentTrashed === true)
    )
      return { tone: 'neutral', key: 'admin.blog.trash.label' };
    if (entry.target.type === 'group')
      return entry.address?.enabled === true
        ? { tone: 'info', key: 'admin.pages.state.address' }
        : { tone: 'neutral', key: 'admin.pages.state.noAddress' };
    if (page?.kind === 'listing')
      return page.published
        ? { tone: 'success', key: 'admin.blog.published' }
        : { tone: 'warning', key: 'admin.blog.draft' };
    if (page?.kind === 'page') {
      const state = this.stateByContent().get(page.contentId ?? '');
      return state === undefined
        ? { tone: 'neutral', key: 'admin.pages.state.unknown' }
        : {
            tone: state === 'published' ? 'success' : state === 'scheduled' ? 'info' : 'warning',
            key: `admin.blog.${state}`,
          };
    }
    return { tone: 'neutral', key: 'admin.pages.state.link' };
  }
  /** The resulting address in the admin language, or the first language that has one. */
  protected rowUrl(entry: AdminNavigationEntry): string {
    const paths =
      entry.target.type === 'category'
        ? this.loaded.value()?.categories.find(item => item.id === entry.target.value)?.paths
        : entry.target.type === 'group'
          ? entry.address?.paths
          : this.pageOf(entry)?.paths;
    const locale = this.locale();
    const language =
      paths?.[locale] !== undefined
        ? locale
        : SUPPORTED_LOCALES.find(code => paths?.[code] !== undefined);
    const path = language === undefined ? undefined : paths?.[language];
    if (this.contentV4) return path ?? '';
    // Legacy group paths are complete; legacy page paths may be relative to the language.
    return path === undefined ? '' : path.startsWith('/') ? path : `/${language}/${path}`;
  }
  protected rowPage(entry: AdminNavigationEntry): string | null {
    return this.contentV4 && this.session.can('page.read')
      ? (this.pageOf(entry)?.id ?? null)
      : null;
  }
  protected rowContent(entry: AdminNavigationEntry): string | null {
    const page = this.pageOf(entry);
    return page?.kind === 'page' ? page.contentId : null;
  }
  private pageOf(entry: AdminNavigationEntry): ManagedPage | undefined {
    return entry.target.type === 'managed'
      ? this.loaded.value()?.pages?.find(row => row.id === entry.target.value)
      : undefined;
  }
  protected languageSummary(entry: AdminNavigationEntry): string {
    return Object.keys(entry.labels).join(', ');
  }
  protected name(entry: AdminNavigationEntry): string {
    if (this.contentV4 && entry.target.type === 'category') {
      const category = this.loaded.value()?.categories.find(item => item.id === entry.target.value);
      return (
        entry.labels[this.locale()] ??
        category?.labels[this.locale()] ??
        entry.labels[this.site()?.defaultLocale ?? DEFAULT_LOCALE] ??
        category?.labels[this.site()?.defaultLocale ?? DEFAULT_LOCALE] ??
        Object.values(entry.labels)[0] ??
        Object.values(category?.labels ?? {})[0] ??
        this.translate('admin.navigation.missingCategory')
      );
    }
    if (this.contentV4 && entry.target.type === 'managed') {
      const page = this.pageOf(entry);
      return (
        entry.labels[this.locale()] ??
        page?.labels[this.locale()] ??
        Object.values(entry.labels)[0] ??
        page?.labels[this.site()?.defaultLocale ?? DEFAULT_LOCALE] ??
        Object.values(page?.labels ?? {})[0] ??
        this.translate('admin.pages.existingPage')
      );
    }
    return navigationName(entry, this.locale());
  }
  protected pathName(entry: AdminNavigationEntry): string {
    const names = [this.name(entry)];
    let parent = entry.parentId;
    while (parent !== null) {
      const ancestor = this.entries().find(row => row.id === parent);
      if (ancestor === undefined) break;
      names.unshift(this.name(ancestor));
      parent = ancestor.parentId;
    }
    return names.join(' / ');
  }
  private previewLanguage(): Locale {
    const locale = this.previewLocale();
    return isLocale(locale) ? locale : DEFAULT_LOCALE;
  }
  private locale(): Locale {
    const locale = this.language();
    return isLocale(locale) ? locale : DEFAULT_LOCALE;
  }
  private translate(key: string): string {
    this.language();
    return this.text.translate<string>(key);
  }
  private request<T>(request: Observable<T>): Promise<T> {
    return firstValueFrom(request.pipe(takeUntilDestroyed(this.destroy)));
  }
  /** Nothing the attempt before said stays. */
  private begin(): void {
    this.saveFailure.clear();
    this.error.set('');
    this.errorLanguage.set('');
    this.urlFeedback.set(false);
    this.notice.set('');
  }
  private async run(action: () => Promise<void>, retrySave?: () => Promise<void>): Promise<void> {
    this.begin();
    this.busy.set(true);
    try {
      await action();
    } catch (error: unknown) {
      if (this.saveFailure.told()) return;
      if (retrySave && this.saveFailure.capture(error, retrySave)) return;
      if (!this.destroy.destroyed && !(error instanceof Error && error.name === 'AbortError')) {
        const problem = toApiError(error);
        const status = problem.status;
        if (
          problem.violations.some(
            row => row.field === 'target.value' && row.code === 'document_not_public',
          )
        ) {
          this.documentError.set(this.model().value.trim());
          return;
        }
        const parent = problem.violations.find(violation => violation.code === 'parent_language');
        const language = /^translations\.([a-z]{2})\.slug$/.exec(parent?.field ?? '')?.[1];
        const missingLanguage = language && isLocale(language) ? LANGUAGE_NAMES[language] : '';
        this.errorLanguage.set(missingLanguage);
        this.urlFeedback.set(
          problem.pageRoute === 'route_collision' || problem.pageRoute === 'reserved_route',
        );
        this.errorPath.set(problem.routeConflict?.path ?? '');
        this.error.set(
          this.refusal.take(error) ??
            (missingLanguage
              ? 'admin.page.editor.parentLanguage'
              : this.urlFeedback()
                ? problem.routeConflict === undefined
                  ? 'admin.pages.invalidUrl'
                  : 'admin.pages.routeConflict'
                : status === 409
                  ? 'admin.navigation.conflict'
                  : status === 422
                    ? 'admin.navigation.invalid'
                    : 'admin.navigation.failed'),
        );
      }
    } finally {
      this.busy.set(false);
    }
  }
}
