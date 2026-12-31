import { NgTemplateOutlet } from '@angular/common';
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
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { rxResource, takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { disabled, FormField, form } from '@angular/forms/signals';
import { ActivatedRoute, convertToParamMap, Router, RouterLink } from '@angular/router';
import { AdminNavigationApi, CONTENT_MODEL_V4, toApiError } from '@basic/api';
import {
  AccordionItem,
  ActionBar,
  AdminSaveRecovery,
  Alert,
  Button,
  Card,
  Checkbox,
  Dialog,
  EmptyState,
  ErrorState,
  FormFieldWrapper,
  Input,
  MenuButton,
  Pagination,
  RefusalNotice,
  SearchField,
  Select,
  Skeleton,
  Tab,
  Tabs,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  type AdminBlogTerm,
  type AdminBlogTermDetail,
  type BlogRoot,
  type BlogRootRemoval,
  type BlogSlugChange,
  BlogTaxonomyApi,
  type BlogTaxonomyKind,
  type BlogTermChange,
  type BlogTermDeletion,
} from '@basic/contexts/blog/api';
import { RootLabelDialog, rootLabelsModel } from '@basic/contexts/content/admin/structure';
import {
  invalidTaxonomyLocale,
  taxonomyChange,
  taxonomyDestinations,
  taxonomyModel,
  taxonomyName,
  taxonomyPathName,
  taxonomySiblingOrder,
  taxonomyTree,
} from '@basic/contexts/content/publication';
import {
  ADMIN_LIST_IDS,
  AdminListPreferences,
  type AdminListResult,
  AdminListSelection,
  changeAdminListSize,
  type LeaveConfirmation,
  normalizeAdminListRoute,
  PersonWatch,
  standardListProfile,
  type TrashAction,
  trashActions,
  trashActionText,
} from '@basic/features/admin-layout';
import { changedLabelOf } from '@basic/features/admin-layout/admin-list-result.pipe';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import { listResource } from '@basic/features/admin-layout/list-resource';
import { ListRows } from '@basic/features/admin-layout/list-rows/list-rows';
import { ListSelectAll } from '@basic/features/admin-layout/list-toolbar/list-select-all/list-select-all';
import {
  type ListAction,
  ListToolbar,
  REMOVES,
} from '@basic/features/admin-layout/list-toolbar/list-toolbar';
import {
  DEFAULT_LOCALE,
  editorLanguage,
  isLocale,
  LANGUAGE_NAMES,
  type Locale,
  SUPPORTED_LOCALES,
} from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { catchError, firstValueFrom, forkJoin, map, type Observable, of, throwError } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';

import { blogError } from './blog-data';

interface DestructiveAction {
  readonly action: TrashAction | 'merge';
  readonly kind: BlogTaxonomyKind;
  readonly source: AdminBlogTermDetail;
}
interface SlugProposal {
  readonly changes: readonly BlogSlugChange[];
  readonly perform: () => Promise<void>;
}

interface TaxonomyPageSource {
  readonly page: number;
  readonly filters: string;
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'unload($event)' },
  imports: [
    AdminPageActions,
    AdminSaveRecovery,
    AccordionItem,
    ActionBar,
    Alert,
    Button,
    Card,
    Checkbox,
    Dialog,
    RootLabelDialog,
    RouterLink,
    EmptyState,
    ErrorState,
    FormField,
    FormFieldWrapper,
    Input,
    ListSelectAll,
    ListRows,
    ListToolbar,
    MenuButton,
    Pagination,
    SearchField,
    NgTemplateOutlet,
    Select,
    Skeleton,
    Tab,
    Tabs,
    TranslocoPipe,
  ],
  selector: 'bx-admin-blog-taxonomy',
  styleUrl: './admin-blog-taxonomy.scss',
  templateUrl: './admin-blog-taxonomy.html',
})
export class AdminBlogTaxonomy implements LeaveConfirmation {
  protected readonly saveFailure = new AdminSaveFailure();
  private readonly api = inject(BlogTaxonomyApi);
  protected readonly contentV4 = inject(CONTENT_MODEL_V4, { optional: true }) ?? false;
  protected canStructureRead(): boolean {
    return this.session.can(this.contentV4 ? 'structure.read' : 'navigation.write');
  }
  protected canStructureWrite(): boolean {
    return this.session.can(this.contentV4 ? 'structure.write' : 'navigation.write');
  }
  private readonly navigationInjector = inject(Injector);
  protected readonly navigationRoots = rxResource({
    params: () => (this.kind() === 'categories' && this.canStructureRead() ? true : undefined),
    stream: () =>
      this.navigationInjector
        .get(AdminNavigationApi)
        .roots()
        .pipe(catchError(error => throwError(() => toApiError(error)))),
  });
  protected readonly navigationRoot = signal('nav:main');
  protected readonly navigationRootOptions = computed(() =>
    (this.navigationRoots.hasValue() ? this.navigationRoots.value().items : []).map(root => ({
      value: root.key,
      label: this.rootName(root),
    })),
  );

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly text = inject(TranslocoService);
  private readonly toast = inject(ToastService);
  private readonly refusal = inject(RefusalNotice);
  private readonly lang = toSignal(
    this.text.langChanges$.pipe(catchError(() => of(DEFAULT_LOCALE))),
  );
  private decide: ((answer: boolean) => void) | null = null;
  private navigationPending = false;
  private navigationLeaveApproval: object | null = null;
  protected readonly session = inject(AdminSession);
  protected readonly kind = signal<BlogTaxonomyKind>(
    this.route.snapshot.data['taxonomyKind'] === 'tags' ? 'tags' : 'categories',
  ).asReadonly();
  protected readonly selectedRoot = signal(
    this.route.snapshot.queryParamMap?.get('root') ?? 'blog:categories',
  );
  protected readonly rootSelection = signal(this.selectedRoot());
  protected readonly rootEditing = signal<BlogRoot | null | undefined>(undefined);
  protected readonly rootModel = signal(rootLabelsModel());
  private readonly rootBaseline = signal(JSON.stringify(this.rootModel()));
  private rootRevision = 0;
  protected readonly rootConflict = signal(false);
  protected readonly rootRemoval = signal<BlogRootRemoval | null>(null);
  protected readonly rootAcknowledged = signal(false);
  protected readonly allCategories = signal<readonly AdminBlogTerm[]>([]);
  protected readonly roots = rxResource({
    params: () =>
      this.kind() === 'categories' && this.session.can('blog.read') ? true : undefined,
    stream: () => this.api.roots().pipe(catchError(error => throwError(() => toApiError(error)))),
  });
  protected readonly rootOptions = computed(() =>
    (this.roots.hasValue() ? this.roots.value().items : []).map(root => ({
      value: root.key,
      label: this.rootName(root),
    })),
  );
  protected readonly currentRoot = computed(() =>
    this.roots.hasValue()
      ? this.roots.value().items.find(root => root.key === this.selectedRoot())
      : undefined,
  );
  private focusTermId: string | null = null;
  protected readonly view = linkedSignal<'tree' | 'list'>(() =>
    this.routeParams().get('view') === 'list' ? 'list' : 'tree',
  );
  protected readonly query = signal('');
  protected readonly sort = signal('name');
  protected readonly tagView = computed(() => {
    const status = this.routeParams().get('status');
    return status === 'trash' ? 2 : status === 'unused' ? 1 : 0;
  });
  protected readonly categoryTab = computed(() =>
    this.routeParams().get('status') === 'trash' ? 1 : 0,
  );
  protected readonly inTrash = computed(() =>
    this.kind() === 'tags' ? this.tagView() === 2 : this.categoryTab() === 1,
  );
  private readonly toolbar = viewChild<ListToolbar<TrashAction>>(ListToolbar);
  protected readonly actionText = trashActionText;
  protected destructiveActionText(): string {
    const action = this.destructive()?.action;
    return action === 'merge' ? 'admin.blog.taxonomy.mergeTags' : trashActionText(action ?? 'move');
  }
  protected readonly termActions = computed(() =>
    trashActions(this.inTrash(), this.session.can('blog.delete')),
  );
  protected readonly bulkAction = signal<TrashAction>('move');
  protected readonly changedLabel = computed(() => changedLabelOf(this.bulkAction()));
  protected readonly bulkIncludesDefault = computed(
    () =>
      this.selection
        .pending()
        ?.rows.some(row =>
          this.shown().some(term => term.id === row.id && term.isDefault === true),
        ) === true,
  );
  protected async chooseTermView(index: number): Promise<void> {
    if (this.busy() || !(await this.canLeave()) || this.destroy.destroyed) return;
    this.closeEditor(false);
    this.selection.clear();
    void this.showTermView(index);
  }
  private showTermView(index: number): Promise<boolean> {
    const tree = this.kind() === 'categories' && index === 0 && this.view() === 'tree';
    const statuses = this.kind() === 'tags' ? [null, 'unused', 'trash'] : [null, 'trash'];
    return this.router.navigate([], {
      queryParams: {
        ...this.listRoute().queryParams,
        status: statuses[index] ?? null,
        page: tree ? null : 1,
        size: tree ? null : this.pageSize(),
      },
      preserveFragment: true,
    });
  }
  private readonly preferences = inject(AdminListPreferences);
  protected readonly listProfile = standardListProfile(this.kind() === 'tags' ? 50 : 20);
  private readonly pagingNames = { page: 'page', size: 'size' };
  protected readonly flatMode = computed(
    () => this.inTrash() || this.kind() === 'tags' || this.view() === 'list',
  );
  private readonly routeParams = toSignal(this.route.queryParamMap ?? of(convertToParamMap({})), {
    initialValue: convertToParamMap({}),
  });
  private readonly listId = computed(() =>
    this.kind() === 'tags' ? ADMIN_LIST_IDS.tags : ADMIN_LIST_IDS.categories,
  );
  private readonly listRoute = computed(() => {
    const params = this.routeParams();
    const raw = (key: string): unknown =>
      params.getAll(key).length > 1 ? params.getAll(key) : params.get(key);
    return normalizeAdminListRoute(
      {
        ...params.keys.reduce<Record<string, unknown>>(
          (all, key) => ({ ...all, [key]: params.get(key) }),
          {},
        ),
        page: raw('page'),
        size: raw('size'),
      },
      this.pagingNames,
      this.listProfile,
      this.preferences.read(this.session.me()?.id, this.listId(), this.listProfile),
    );
  });
  protected readonly pageSize = computed(() => this.listRoute().state.size);
  protected readonly page = linkedSignal<TaxonomyPageSource, number>({
    source: () => ({
      page: this.listRoute().state.page,
      filters: JSON.stringify([this.query(), this.sort(), this.selectedRoot()]),
    }),
    computation: (current, previous) =>
      previous && previous.source.filters !== current.filters ? 1 : current.page,
  });
  protected readonly sortOptions = computed(() => [
    { value: 'name', label: this.translate('admin.blog.taxonomy.name') },
    { value: 'usage', label: this.translate('admin.blog.taxonomy.mostUsed') },
  ]);
  protected readonly nameTaken = signal<Locale | null>(null);
  protected readonly languageNames = LANGUAGE_NAMES;
  private readonly pendingFocus = signal<string | null | undefined>(undefined);
  private readonly person = new PersonWatch(() => JSON.stringify(this.bulkContext()));
  private readonly rowBusy = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly noticeParams = signal<Record<string, number>>({});
  protected readonly selectedLanguage = signal(0);
  protected readonly editing = signal<AdminBlogTerm | null | undefined>(undefined);
  protected readonly model = signal(taxonomyModel(null));
  protected readonly baseline = signal(JSON.stringify(this.model()));
  protected readonly dirty = computed(
    () => this.editing() !== undefined && JSON.stringify(this.model()) !== this.baseline(),
  );
  protected readonly proposal = signal<SlugProposal | null>(null);
  protected readonly destructive = signal<DestructiveAction | null>(null);
  protected readonly destructiveName = computed(() => {
    const action = this.destructive();
    return action === null ? '' : this.name(action.source);
  });
  protected readonly reassignTo = signal('');
  protected readonly childPolicy = signal('move_up');
  protected readonly childParentId = signal('');
  protected readonly leaving = signal(false);
  protected readonly languages = SUPPORTED_LOCALES.map(locale => ({
    locale,
    name: LANGUAGE_NAMES[locale],
  }));
  protected readonly fields = form(this.model, path => {
    disabled(
      path,
      () => !this.session.can('blog.write') || this.busy() || this.proposal() !== null,
    );
  });
  private readonly bulkAuthorization = computed(
    () => ({
      account: this.session.me?.()?.id,
      generation: this.session.generation?.(),
      read: this.session.can('blog.read'),
      remove: this.session.can('blog.delete'),
    }),
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
  protected readonly loaded = listResource(
    {
      params: () =>
        this.bulkAuthorization().read
          ? {
              authorization: this.bulkAuthorization(),
              kind: this.kind(),
              root: this.kind() === 'categories' ? this.selectedRoot() : undefined,
            }
          : undefined,
      stream: ({ params }) =>
        forkJoin({
          normal:
            params.kind === 'categories'
              ? this.api.list(params.kind, params.root)
              : this.api.list(params.kind),
          trash: this.api.list(params.kind, params.root, true),
        }).pipe(
          map(({ normal, trash }) => ({
            items: normal.items,
            trashItems: trash.items,
            authorization: params.authorization,
          })),
          catchError(error => throwError(() => toApiError(error))),
        ),
    },
    { entries: answer => answer.items.length + answer.trashItems.length },
  );
  protected readonly normalTerms = computed(() =>
    this.loaded.hasValue() ? this.loaded.value().items : [],
  );
  protected readonly flatLoaded = listResource(
    {
      params: () =>
        this.flatMode() && this.bulkAuthorization().read && this.loaded.hasValue()
          ? {
              kind: this.kind(),
              query: this.query(),
              page: this.page(),
              size: this.pageSize(),
              sort: this.sort(),
              unused: this.tagView() === 1,
              trash: this.inTrash(),
              locale: this.locale(),
              root: this.kind() === 'categories' ? this.selectedRoot() : undefined,
              catalogue: this.loaded.value(),
              authorization: this.bulkAuthorization(),
            }
          : undefined,
      stream: ({ params }) =>
        this.api.page(params.kind, {
          page: params.page,
          size: params.size,
          q: params.query,
          locale: params.locale,
          sort: params.sort === 'usage' ? 'usage' : 'name',
          unused: params.unused,
          trash: params.trash,
          ...(params.root === undefined ? {} : { root: params.root }),
        }),
    },
    { entries: answer => answer.items.length, query: ({ catalogue: _, ...query }) => query },
  );
  protected readonly trashTerms = computed(() =>
    this.loaded.hasValue() ? this.loaded.value().trashItems : [],
  );
  protected readonly terms = computed(() =>
    this.inTrash() ? this.trashTerms() : this.normalTerms(),
  );
  protected readonly tree = computed(() => taxonomyTree(this.terms(), this.query(), this.locale()));
  protected readonly flat = computed(() => {
    const fold = (value: string): string => {
      const lower = value.toLocaleLowerCase(this.locale());
      return this.kind() === 'tags' ? lower.normalize('NFD').replace(/\p{M}/gu, '') : lower;
    };
    const search = fold(this.query().trim());
    const rows = this.terms().filter(
      term =>
        (this.kind() !== 'tags' || this.tagView() !== 1 || term.postCount === 0) &&
        (search === '' ||
          term.translations.some(row => fold(`${row.name} ${row.slug}`).includes(search))),
    );
    return this.kind() === 'categories'
      ? rows
      : rows.sort(
          (a, b) =>
            (this.sort() === 'usage' ? b.postCount - a.postCount : 0) ||
            this.name(a).localeCompare(this.name(b), this.locale()),
        );
  });
  protected readonly unused = computed(
    () => this.normalTerms().filter(term => term.postCount === 0).length,
  );
  protected readonly pages = computed(() =>
    this.flatLoaded.hasValue() ? this.flatLoaded.value().pages : 1,
  );
  protected readonly shown = computed(() =>
    this.flatMode()
      ? this.flatLoaded.hasValue()
        ? this.flatLoaded.value().items.filter(term => (term.trashed === true) === this.inTrash())
        : []
      : this.flat(),
  );

  private readonly bulkContext = computed(() => ({
    authorization: this.bulkAuthorization(),
    root: this.selectedRoot(),
    kind: this.kind(),
    view: this.view(),
    search: this.query(),
    page: this.page(),
    size: this.pageSize(),
    sort: this.sort(),
    tagView: this.tagView(),
    categoryTab: this.categoryTab(),
  }));
  protected readonly listSelection = computed(
    () =>
      this.session.can('blog.delete') &&
      (this.inTrash() || this.kind() === 'tags' || this.view() === 'list'),
  );
  protected readonly selection = new AdminListSelection(
    () =>
      this.listSelection() &&
      (!this.flatMode() || this.flatLoaded.current() !== undefined) &&
      this.loaded.current()?.authorization === this.bulkAuthorization()
        ? {
            context: JSON.stringify(this.bulkContext()),
            rows: this.shown().map(term => ({ id: term.id, label: this.name(term) })),
          }
        : undefined,
    () => this.bulkContext(),
    () => this.bulkAuthorization(),
  );
  protected readonly busy = computed(() => this.rowBusy() || this.selection.busy());
  protected readonly bulkResult = linkedSignal<AdminListResult | null>(() => {
    this.bulkContext();
    return null;
  });
  private readonly bulkFocusPending = signal(false);
  protected countKey(count: number, key = 'confirmation', scope = 'admin.selection.'): string {
    return scope + key + '.' + new Intl.PluralRules(this.locale()).select(count);
  }
  protected resize(size: number): void {
    if (size === this.pageSize()) return;
    const next = changeAdminListSize(
      this.listRoute().queryParams,
      this.pagingNames,
      this.listProfile,
      size,
    );
    if (next === this.listRoute().queryParams) return;
    this.preferences.write(this.session.me()?.id, this.listId(), this.listProfile, size);
    void this.router.navigate([], { queryParams: next, preserveFragment: true });
  }
  protected chooseListView(view: 'tree' | 'list'): void {
    this.view.set(view);
    void this.router.navigate([], {
      queryParams: {
        ...this.listRoute().queryParams,
        view: view === 'list' ? 'list' : null,
        page: view === 'list' ? 1 : null,
        size: view === 'list' ? this.pageSize() : null,
      },
      preserveFragment: true,
    });
  }

  protected focusSelection(): void {
    this.toolbar()?.focusSelection();
  }
  protected readonly bulkActions = computed((): readonly ListAction<TrashAction>[] => {
    this.locale();
    return this.listSelection()
      ? this.termActions().map(action => ({
          id: action,
          label: this.text.translate<string>(this.actionText(action)),
          ...(action === 'restore' ? {} : REMOVES),
        }))
      : [];
  });
  protected selectTerm(id: string, checked: boolean): void {
    this.selection.select(
      checked
        ? [...this.selection.selectedIds(), id]
        : this.selection.selectedIds().filter(value => value !== id),
    );
  }
  protected selectPage(checked: boolean): void {
    this.selection.select(checked ? this.shown().map(term => term.id) : []);
  }
  protected async prepareBulk(action: TrashAction): Promise<void> {
    if (this.busy() || !(await this.canLeave()) || this.destroy.destroyed) return;
    if (this.editing() !== undefined) this.closeEditor();
    if (!this.termActions().includes(action)) return;
    this.bulkAction.set(action);
    this.selection.prepare(() => true);
  }
  protected async deleteSelected(): Promise<void> {
    const consent = this.selection.pending();
    if (!consent || this.busy()) return;
    this.focusSelection();
    const context = this.bulkContext(),
      kind = this.kind(),
      root = this.requestRoot();
    const action = this.bulkAction();
    let stopped = false;
    const result = await this.selection.execute(
      consent,
      () => true,
      async (row, current) => {
        if (stopped || this.destroy.destroyed || !this.session.can('blog.delete'))
          return { outcome: 'skipped', reason: 'unattempted' };
        try {
          const term = await this.request(
            this.api.get(kind, row.id, root, { handleForbidden: true }),
          );
          if (!current() || !this.session.can('blog.delete')) return 'skipped';
          if ((term.trashed === true) !== this.inTrash())
            return { outcome: 'skipped', reason: 'conflict' };
          if (
            (action === 'purge' && (term.postCount > 0 || term.childCount > 0)) ||
            (action === 'move' && term.childCount > 0)
          )
            return { outcome: 'skipped', reason: 'termDecision' };
          const confirmation = { confirm: true as const, usageRevision: term.usageRevision };
          const write: Observable<unknown> =
            action === 'purge'
              ? adminMutation(
                  this.api.remove(kind, row.id, confirmation, root, { handleForbidden: true }),
                  'outcome',
                )
              : adminMutation(
                  this.api[action === 'move' ? 'trash' : 'restore'](
                    kind,
                    row.id,
                    confirmation,
                    root,
                    { handleForbidden: true },
                  ),
                  'outcome',
                );
          await this.request(write);
          return 'changed';
        } catch (error) {
          const failure = toApiError(error);
          if (failure.status === 401 || failure.status === 403) stopped = true;
          return {
            outcome: failure.status >= 400 && failure.status < 500 ? 'failed' : 'unknown',
            reason:
              failure.status === 409
                ? 'conflict'
                : failure.status === 403
                  ? 'forbidden'
                  : failure.status === 404
                    ? 'missing'
                    : failure.status >= 400 && failure.status < 500
                      ? 'failed'
                      : 'unknown',
          };
        }
      },
    );
    if (result && !this.destroy.destroyed) {
      this.bulkResult.set(result);
      this.bulkFocusPending.set(context === this.bulkContext());
      if (!stopped && context === this.bulkContext()) this.loaded.reload();
    }
  }

  constructor() {
    effect(() => {
      const route = this.listRoute();
      const page = this.page();
      if (this.flatMode() && (route.needsCanonicalization || page !== route.state.page))
        void this.router.navigate([], {
          queryParams: {
            ...route.queryParams,
            page,
            ...(this.kind() === 'categories' && !this.inTrash() ? { view: 'list' } : {}),
          },
          replaceUrl: true,
          preserveFragment: true,
        });
    });
    afterRenderEffect(() => {
      if (this.busy()) return;
      const result = this.bulkResult();
      if (
        !this.loaded.isLoading() &&
        this.loaded.hasValue() &&
        this.flatMode() &&
        !this.flatLoaded.isLoading() &&
        this.flatLoaded.hasValue() &&
        this.page() > this.pages()
      ) {
        void this.person.own(() => this.page.set(this.pages()));
        // Pagination recovery must retain the outcome of the completed deletion.
        if (result) this.bulkResult.set(result);
      }
      if (result && this.bulkFocusPending()) {
        this.bulkFocusPending.set(false);
        const context = this.bulkContext();
        afterNextRender(
          () => {
            if (context === this.bulkContext()) this.toolbar()?.returnToSelection();
          },
          { injector: this.navigationInjector },
        );
      }
    });
    afterRenderEffect(() => {
      const id = this.pendingFocus();
      if (this.flatMode() && (this.flatLoaded.isLoading() || !this.flatLoaded.hasValue())) return;
      if (id === undefined || this.loaded.isLoading() || !this.loaded.hasValue()) return;
      if (this.person.goneOn()) {
        this.pendingFocus.set(undefined);
        return;
      }
      const index = this.flat().findIndex(term => term.id === id);
      if (id !== null && index < 0 && this.terms().some(term => term.id === id)) {
        void this.person.own(() => {
          this.query.set('');
          return this.kind() === 'tags' && this.tagView() !== 0 && this.showTermView(0);
        });
        return;
      }
      const page =
        index < 0 ? Math.min(this.page(), this.pages()) : Math.floor(index / this.pageSize()) + 1;
      if (this.flatMode() && page !== this.page()) {
        void this.person.own(() => this.page.set(page));
        return;
      }
      this.pendingFocus.set(undefined);
      setTimeout(() => {
        if (!this.person.goneOn()) this.focusTerm(id);
      });
    });
  }
  protected readonly parentOptions = computed(() => [
    { value: '', label: this.translate('admin.blog.taxonomy.root') },
    ...taxonomyDestinations(this.terms(), this.editing()?.id ?? null).map(term => ({
      value: term.id,
      label: taxonomyPathName(term, this.terms(), this.locale()),
    })),
  ]);
  protected readonly postTargets = computed(() => [
    {
      value: '',
      label: this.translate(
        this.kind() === 'tags'
          ? 'admin.blog.taxonomy.noReplacementTag'
          : 'admin.blog.taxonomy.removeMembership',
      ),
    },
    ...(this.kind() === 'categories' && this.allCategories().length
      ? this.allCategories()
      : this.normalTerms()
    )
      .filter(term => term.id !== this.destructive()?.source.id)
      .map(term => {
        const count = this.text.translate<string>('admin.blog.taxonomy.postCount', {
          count: term.postCount,
        });
        return {
          value: term.id,
          label:
            this.kind() === 'categories'
              ? this.destinationName(term)
              : `${this.name(term)} (${count})`,
        };
      }),
  ]);
  protected readonly mergeTargets = computed(() =>
    this.postTargets().filter(option => option.value !== ''),
  );
  protected readonly childTargets = computed(() => [
    { value: '', label: this.translate('admin.blog.taxonomy.root') },
    ...taxonomyDestinations(this.normalTerms(), this.destructive()?.source.id ?? null).map(
      term => ({
        value: term.id,
        label: taxonomyPathName(term, this.terms(), this.locale()),
      }),
    ),
  ]);
  protected readonly childPolicies = computed(() => [
    { value: 'move_up', label: this.translate('admin.blog.taxonomy.promote') },
    { value: 'reassign', label: this.translate('admin.blog.taxonomy.reassignChildren') },
  ]);
  protected readonly loadError = computed(() =>
    this.problem(this.loaded.error() ?? this.flatLoaded.error()),
  );
  protected readonly ancestorWarnings = computed(() => {
    const term = this.editing();
    return term === null || term === undefined
      ? []
      : Object.entries(term.missingAncestors)
          .filter(([, ids]) => ids !== undefined && ids.length > 0)
          .map(([locale]) => (isLocale(locale) ? LANGUAGE_NAMES[locale] : locale));
  });

  protected async openNavigation(): Promise<void> {
    if (
      this.navigationPending ||
      !this.canStructureWrite() ||
      !(await this.canLeave()) ||
      this.destroy.destroyed
    )
      return;
    // Only this navigation's route guard may consume the confirmation; keep the draft until it succeeds.
    const approval = {};
    this.navigationPending = true;
    this.navigationLeaveApproval = approval;
    try {
      await this.router.navigate(['/content/structure'], {
        queryParams: { root: this.navigationRoot() === 'nav:main' ? null : this.navigationRoot() },
        queryParamsHandling: 'merge',
        info: approval,
      });
    } finally {
      this.navigationPending = false;
      this.navigationLeaveApproval = null;
    }
  }
  protected rootName(root: Pick<BlogRoot, 'labels'>): string {
    return root.labels[this.locale()] ?? root.labels.en ?? Object.values(root.labels)[0] ?? '';
  }
  protected rootMovable(direction: -1 | 1): boolean {
    const items = this.roots.hasValue() ? this.roots.value().items : [];
    const index = items.findIndex(root => root.key === this.selectedRoot());
    return index >= 0 && items[index + direction] !== undefined;
  }
  protected async changeRoot(key: string): Promise<void> {
    this.rootSelection.set(key);
    if (
      key === this.selectedRoot() ||
      this.busy() ||
      !(await this.canLeave()) ||
      this.destroy.destroyed
    ) {
      this.rootSelection.set(this.selectedRoot());
      return;
    }
    this.closeEditor();
    this.selectRoot(key);
  }
  private selectRoot(key: string): void {
    this.selectedRoot.set(key);
    this.rootSelection.set(key);
    this.query.set('');
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { root: key === 'blog:categories' ? null : key },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    setTimeout(() => this.host.querySelector<HTMLSelectElement>('.root-selector select')?.focus());
  }
  protected async editRoot(root: BlogRoot | null): Promise<void> {
    if (
      !this.session.can('blog.write') ||
      !this.roots.hasValue() ||
      this.busy() ||
      !(await this.canLeave())
    )
      return;
    this.closeEditor();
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
      !this.session.can('blog.write') ||
      this.busy() ||
      this.rootConflict() ||
      this.rootEditing() === undefined
    )
      return;
    this.begin();
    const labels = Object.fromEntries(
      Object.entries(this.rootModel())
        .filter(([, value]) => value.trim() !== '')
        .map(([locale, value]) => [locale, value.trim()]),
    );
    if (
      Object.keys(labels).length === 0 ||
      Object.values(labels).some(value => value.length > 120)
    ) {
      this.error.set('admin.blog.roots.invalid');
      return;
    }
    const before = this.roots.hasValue() ? this.roots.value().items.map(root => root.key) : [];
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
        this.selectRoot('blog:categories');
        this.notice.set('admin.blog.roots.notFound');
      }
      this.roots.reload();
    });
  }
  protected async moveRoot(direction: -1 | 1): Promise<void> {
    if (
      !this.session.can('blog.write') ||
      this.busy() ||
      !this.rootMovable(direction) ||
      !(await this.canLeave())
    )
      return;
    if (!this.roots.hasValue()) return;
    const catalog = this.roots.value();
    const keys = catalog.items.map(root => root.key);
    const index = keys.indexOf(this.selectedRoot()),
      other = keys[index + direction];
    if (other === undefined) return;
    keys[index + direction] = this.selectedRoot();
    keys[index] = other;
    this.closeEditor();
    await this.run(async () => {
      await this.request(adminMutation(this.api.reorderRoots(catalog.revision, keys), 'outcome'));
      this.roots.reload();
      this.notice.set('admin.blog.roots.saved');
    });
  }
  protected async prepareRootRemoval(): Promise<void> {
    if (!this.session.can('blog.delete') || this.busy() || !(await this.canLeave())) return;
    this.closeEditor();
    await this.run(async () => {
      const preview = await this.request(this.api.rootRemoval(this.selectedRoot()));
      this.rootRemoval.set(preview);
      this.rootAcknowledged.set(false);
    });
  }
  protected async removeRoot(): Promise<void> {
    const preview = this.rootRemoval();
    if (
      preview === null ||
      !this.session.can('blog.delete') ||
      this.busy() ||
      !this.rootAcknowledged() ||
      (preview.mode === 'delete' && preview.categoryCount > 0)
    )
      return;
    await this.run(async () => {
      try {
        await this.request(adminMutation(this.api.removeRoot(preview), 'outcome'));
        this.rootRemoval.set(null);
        this.roots.reload();
        if (preview.mode === 'delete') this.selectRoot('blog:categories');
        else this.loaded.reload();
        this.noticeParams.set({ count: preview.removedIds.length });
        this.notice.set(
          preview.mode === 'delete'
            ? 'admin.blog.roots.deleted'
            : this.countKey(
                preview.removedIds.length,
                preview.preservedIds.length > 0 ? 'clearedPreserved' : 'cleared',
                'admin.blog.roots.',
              ),
        );
      } catch (error: unknown) {
        if (toApiError(error).status === 409) {
          const current = await this.request(this.api.rootRemoval(preview.key));
          this.rootRemoval.set(current);
          this.rootAcknowledged.set(false);
          this.roots.reload();
          this.notice.set('admin.blog.taxonomy.changed');
          return;
        }
        throw error;
      }
    });
  }
  protected destinationName(term: AdminBlogTerm): string {
    const all = this.allCategories().length ? this.allCategories() : this.terms();
    const label =
      term.rootLabels?.[this.locale()] ??
      term.rootLabels?.en ??
      Object.values(term.rootLabels ?? {})[0];
    const path = taxonomyPathName(term, all, this.locale());
    return label ? `${label} / ${path}` : path;
  }
  private requestRoot(): string | undefined {
    return this.kind() === 'categories' && this.selectedRoot() !== 'blog:categories'
      ? this.selectedRoot()
      : undefined;
  }
  public canLeave(nextUrl?: string): boolean | Promise<boolean> {
    if (
      this.busy() ||
      this.selection.pending() !== null ||
      this.proposal() !== null ||
      this.destructive() !== null ||
      this.rootEditing() !== undefined ||
      this.rootRemoval() !== null
    ) {
      this.toast.show(this.translate('admin.blog.taxonomy.finishAction'), { kind: 'info' });
      return false;
    }
    if (this.leaving()) return false;
    if (!this.dirty()) return true;
    if (
      nextUrl !== undefined &&
      this.navigationLeaveApproval !== null &&
      this.router.currentNavigation()?.extras.info === this.navigationLeaveApproval
    ) {
      this.navigationLeaveApproval = null;
      return true;
    }
    this.leaving.set(true);
    return new Promise(resolve => {
      this.decide = resolve;
    });
  }
  protected answer(value: boolean): void {
    this.decide?.(value);
    this.decide = null;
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
  protected name(term: AdminBlogTerm): string {
    return this.kind() === 'categories' && this.view() === 'list'
      ? taxonomyPathName(term, this.terms(), this.locale())
      : taxonomyName(term, this.locale());
  }
  protected path(term: AdminBlogTerm): string {
    return this.kind() === 'categories'
      ? taxonomyPathName(term, this.terms(), this.locale())
      : this.name(term);
  }
  protected slug(term: AdminBlogTerm): string {
    return (
      (term.translations.find(row => row.locale === this.locale()) ?? term.translations[0])?.slug ??
      ''
    );
  }
  protected async reload(): Promise<void> {
    if (!(await this.canLeave()) || this.destroy.destroyed) return;
    const term = this.editing();
    if (term === undefined || term === null) {
      this.closeEditor();
      this.loaded.reload();
      if (this.kind() === 'categories') this.roots.reload();
      return;
    }
    await this.run(async () => {
      const current = await this.request(
        this.requestRoot() === undefined
          ? this.api.get(this.kind(), term.id)
          : this.api.get(this.kind(), term.id, this.requestRoot()),
      );
      this.editing.set(current);
      this.model.set(taxonomyModel(current));
      this.baseline.set(JSON.stringify(this.model()));
      this.fields().reset();
      this.loaded.reload();
    });
  }
  protected async edit(term: AdminBlogTerm | null): Promise<void> {
    if (
      this.inTrash() ||
      !this.session.can(term === null ? 'blog.write' : 'blog.read') ||
      !(await this.canLeave()) ||
      this.destroy.destroyed
    )
      return;
    this.focusTermId = term?.id ?? null;
    this.editing.set(term);
    this.model.set(taxonomyModel(term));
    this.baseline.set(JSON.stringify(this.model()));
    this.fields().reset();
    this.selectedLanguage.set(editorLanguage());
    this.nameTaken.set(null);
    this.error.set('');
    this.notice.set('');
    setTimeout(() =>
      (
        this.host.querySelector<HTMLInputElement>(
          '.term-form bx-tab:not([hidden]) input:not(:disabled)',
        ) ?? this.host.querySelector<HTMLElement>('.inspector')
      )?.focus(),
    );
  }
  protected async cancel(): Promise<void> {
    if (await this.canLeave()) this.closeEditor();
  }
  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.session.can('blog.write') || this.busy() || this.editing() === undefined) return;
    this.begin();
    const invalid = invalidTaxonomyLocale(this.model(), this.kind());
    const change = taxonomyChange(this.model(), this.kind());
    if (invalid !== null || change.translations.length === 0) {
      this.selectedLanguage.set(invalid === null ? 0 : SUPPORTED_LOCALES.indexOf(invalid));
      this.error.set('admin.blog.taxonomy.invalid');
      return;
    }
    const id = this.editing()?.id ?? null;
    const kind = this.kind();
    await this.run(
      () => this.saveTerm(kind, id, change),
      () => this.save(new Event('submit')),
    );
  }
  protected async move(term: AdminBlogTerm, direction: -1 | 1): Promise<void> {
    if (!this.session.can('blog.write') || this.busy() || !(await this.canLeave())) return;
    const ids = taxonomySiblingOrder(this.terms(), term.id, direction);
    if (ids === null) return;
    this.closeEditor();
    await this.run(async () => {
      await this.request(
        this.requestRoot() === undefined
          ? adminMutation(this.api.reorder(term.parentId, ids), 'outcome')
          : adminMutation(this.api.reorder(term.parentId, ids, this.requestRoot()), 'outcome'),
      );
      this.success('admin.blog.taxonomy.saved');
    });
  }
  protected movable(term: AdminBlogTerm, direction: -1 | 1): boolean {
    return taxonomySiblingOrder(this.terms(), term.id, direction) !== null;
  }
  protected async prepare(term: AdminBlogTerm, action: TrashAction | 'merge'): Promise<void> {
    if (!this.session.can('blog.delete') || this.busy() || !(await this.canLeave())) return;
    if (action === 'merge' ? this.inTrash() : !this.termActions().includes(action)) return;
    const kind = this.kind();
    this.closeEditor();
    await this.run(async () => {
      const source = await this.request(
        this.requestRoot() === undefined
          ? this.api.get(kind, term.id)
          : this.api.get(kind, term.id, this.requestRoot()),
      );
      if (kind === 'categories')
        this.allCategories.set((await this.request(this.api.list('categories'))).items);
      // the detail answer does not carry the default flag of the list row; the confirmation needs it
      this.destructive.set({
        action,
        kind,
        source: { ...source, isDefault: term.isDefault ?? source.isDefault },
      });
      this.reassignTo.set('');
      this.childPolicy.set('move_up');
      this.childParentId.set('');
    });
  }
  protected async confirmDestructive(): Promise<void> {
    const state = this.destructive();
    if (state === null || !this.session.can('blog.delete') || this.busy()) return;
    if (state.action === 'merge' && this.reassignTo() === '') return;
    const options: BlogTermDeletion = {
      confirm: true,
      usageRevision: state.source.usageRevision,
      ...(state.action === 'purge' || state.action === 'merge'
        ? { reassignTo: this.reassignTo() || null }
        : {}),
      ...(state.kind === 'categories' && state.action !== 'restore'
        ? {
            childPolicy: this.childPolicy() === 'reassign' ? 'reassign' : 'move_up',
            childParentId: this.childParentId() || null,
          }
        : {}),
    };
    const target = this.reassignTo();
    await this.run(() => this.destroyTerm(state, options, target));
  }
  protected async acceptProposal(): Promise<void> {
    const proposal = this.proposal();
    if (proposal === null || this.busy()) return;
    this.proposal.set(null);
    await this.run(proposal.perform);
  }
  private async saveTerm(
    kind: BlogTaxonomyKind,
    id: string | null,
    change: BlogTermChange,
  ): Promise<void> {
    if (!this.session.can('blog.write')) return;
    try {
      await this.request(
        this.requestRoot() === undefined
          ? adminMutation(this.api.save(kind, id, change), {
              failure: this.saveFailure,
              retry: () => this.save(new Event('submit')),
            })
          : adminMutation(this.api.save(kind, id, change, this.requestRoot()), {
              failure: this.saveFailure,
              retry: () => this.save(new Event('submit')),
            }),
      );
      this.closeEditor();
      this.success(kind === 'tags' ? 'admin.blog.taxonomy.tagSaved' : 'admin.blog.taxonomy.saved');
    } catch (error: unknown) {
      const problem = toApiError(error);
      if (
        kind === 'tags' &&
        problem.status === 409 &&
        problem.code === 'name_taken' &&
        problem.locale !== undefined
      ) {
        this.nameTaken.set(problem.locale);
        this.selectedLanguage.set(SUPPORTED_LOCALES.indexOf(problem.locale));
        return;
      }
      if (
        !this.offer(error, () => this.saveTerm(kind, id, { ...change, confirmSlugChanges: true }))
      )
        throw error;
    }
  }
  private async destroyTerm(
    state: DestructiveAction,
    options: BlogTermDeletion,
    target: string,
  ): Promise<void> {
    if (!this.session.can('blog.delete')) return;
    this.person.start();
    try {
      if (state.action === 'merge')
        await this.request(
          adminMutation(this.api.merge(state.source.id, target, options.usageRevision), 'outcome'),
        );
      else {
        const write: Observable<unknown> =
          state.action === 'purge'
            ? adminMutation(
                this.api.remove(state.kind, state.source.id, options, this.requestRoot()),
                'outcome',
              )
            : adminMutation(
                this.api[state.action === 'move' ? 'trash' : 'restore'](
                  state.kind,
                  state.source.id,
                  options,
                  this.requestRoot(),
                ),
                'outcome',
              );
        await this.request(write);
      }
      const index = this.flat().findIndex(term => term.id === state.source.id);
      this.pendingFocus.set(
        state.action === 'merge'
          ? target
          : ((this.flat()[index + 1] ?? this.flat()[index - 1])?.id ?? null),
      );
      // What the person did in the dialog does not count, unless it was closed while the request still ran.
      if (this.destructive() !== null) this.person.forget();
      this.destructive.set(null);
      if (this.editing()?.id === state.source.id) this.closeEditor();
      this.success(
        state.action === 'merge'
          ? 'admin.blog.taxonomy.tagMerged'
          : 'admin.trash.' +
              (state.action === 'move'
                ? 'moved'
                : state.action === 'restore'
                  ? 'restored'
                  : 'purged'),
        {
          name: this.name(state.source),
          title: this.name(state.source),
          source: this.name(state.source),
          target: this.name(this.terms().find(term => term.id === target) ?? state.source),
        },
      );
    } catch (error: unknown) {
      const problem = toApiError(error);
      if (problem.violations.some(violation => violation.code === 'trash')) {
        this.loaded.reload();
        this.error.set('admin.blog.taxonomy.inTrash');
        return;
      }
      if (
        problem.status === 409 &&
        (problem.code === 'in_use' || problem.code === 'state_conflict')
      ) {
        const source = await this.request(
          this.requestRoot() === undefined
            ? this.api.get(state.kind, state.source.id)
            : this.api.get(state.kind, state.source.id, this.requestRoot()),
        );
        this.destructive.set({
          ...state,
          source: { ...source, isDefault: state.source.isDefault ?? source.isDefault },
        });
        this.error.set('admin.blog.taxonomy.changed');
      } else if (
        !this.offer(error, () =>
          this.destroyTerm(state, { ...options, confirmSlugChanges: true }, target),
        )
      )
        throw error;
    }
  }
  private offer(error: unknown, perform: () => Promise<void>): boolean {
    const problem = toApiError(error);
    if (
      problem.status !== 409 ||
      problem.code !== 'name_conflict' ||
      problem.taxonomy === undefined
    )
      return false;
    this.proposal.set({ changes: problem.taxonomy.slugChanges, perform });
    return true;
  }
  private closeEditor(restoreFocus = true): void {
    this.editing.set(undefined);
    this.error.set('');
    this.baseline.set(JSON.stringify(this.model()));
    if (restoreFocus) setTimeout(() => this.focusTerm(this.focusTermId));
  }
  private readonly newTerm = viewChild<Button, ElementRef<HTMLElement>>('newTerm', {
    read: ElementRef,
  });

  private focusTerm(id: string | null): void {
    const row = [...this.host.querySelectorAll<HTMLElement>('[data-term-id]')].find(
      item => item.dataset['termId'] === id,
    );
    const fallback = this.inTrash()
      ? this.host.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      : this.newTerm()?.nativeElement.querySelector('button');
    (
      row?.querySelector<HTMLElement>('.select-term:not(:disabled), bx-menu-button > button') ??
      fallback
    )?.focus();
  }
  private success(key: string, params: Record<string, string> = {}): void {
    this.notice.set(Object.keys(params).length ? '' : key);
    this.toast.show(this.text.translate<string>(key, params), { kind: 'success', snackbar: true });
    this.loaded.reload();
  }
  private request<T>(request: Observable<T>): Promise<T> {
    return firstValueFrom(request.pipe(takeUntilDestroyed(this.destroy)));
  }
  /** Nothing the attempt before said stays. */
  private begin(): void {
    this.saveFailure.clear();
    this.nameTaken.set(null);
    this.error.set('');
    this.notice.set('');
    this.noticeParams.set({});
  }
  private async run(action: () => Promise<void>, retrySave?: () => Promise<void>): Promise<void> {
    this.begin();
    this.rowBusy.set(true);
    try {
      await action();
    } catch (error: unknown) {
      if (this.saveFailure.told()) return;
      if (retrySave && this.saveFailure.capture(error, retrySave)) return;
      if (!this.destroy.destroyed) this.error.set(this.refusal.take(error) ?? this.problem(error));
    } finally {
      this.rowBusy.set(false);
    }
  }
  private problem(error: unknown): string {
    const problem = toApiError(error);
    if (problem.violations.some(violation => violation.code === 'trash'))
      return 'admin.blog.taxonomy.inTrash';
    if (problem.status === 400 || problem.status === 422) return 'admin.blog.taxonomy.invalid';
    if (problem.status === 404) return 'admin.blog.taxonomy.notFound';
    if (problem.status === 409 && problem.code === 'name_conflict')
      return 'admin.blog.taxonomy.conflict';
    return blogError(error);
  }
  private locale(): Locale {
    const locale = this.lang();
    return isLocale(locale) ? locale : DEFAULT_LOCALE;
  }
  private translate(key: string): string {
    this.lang();
    return this.text.translate<string>(key);
  }
}
