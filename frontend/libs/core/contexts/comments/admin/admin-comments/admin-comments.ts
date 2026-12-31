import { NgTemplateOutlet } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  effect,
  inject,
  viewChild,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { type ApiParams, ModuleState } from '@basic/api';
import {
  ActionBar,
  Badge,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  FormFieldWrapper,
  injectLocale,
  MenuButton,
  Pagination,
  SearchField,
  Select,
  type SelectOption,
  Tab,
  Table,
  type TableRow,
  Tabs,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  type AdminComment,
  AdminCommentsApi,
  type CommentAction,
  type CommentView,
} from '@basic/contexts/comments/api';
import { customerFilter } from '@basic/features/admin-layout/customer-filter';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { changedLabelOf } from '../../../../features/admin-layout/admin-list-result.pipe';
import { listResource } from '../../../../features/admin-layout/list-resource';
import { ListResultAlert } from '../../../../features/admin-layout/list-result-alert/list-result-alert';
import { ListRows } from '../../../../features/admin-layout/list-rows/list-rows';
import {
  type ActiveFilter,
  ActiveFilters,
} from '../../../../features/admin-layout/list-toolbar/active-filters/active-filters';
import {
  choiceChip,
  searchChip,
} from '../../../../features/admin-layout/list-toolbar/active-filters/filter-chips';
import { ListFilters } from '../../../../features/admin-layout/list-toolbar/list-filters/list-filters';
import {
  type ListAction,
  ListToolbar,
  REMOVES,
} from '../../../../features/admin-layout/list-toolbar/list-toolbar';
import { AdminCommentDetail } from '../admin-comment-detail/admin-comment-detail';
import { CommentActions } from '../comment-actions';
import {
  canReplyToComment,
  commentActionKey,
  commentColumns,
  commentRows,
  customerCommentLink,
} from '../comment-data';
import { CommentReply } from '../comment-reply';

@Component({
  selector: 'bx-admin-comments',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    AdminCommentDetail,
    ActionBar,
    Badge,
    Button,
    Dialog,
    EmptyState,
    ErrorState,
    FormFieldWrapper,
    MenuButton,
    Pagination,
    SearchField,
    Select,
    Tab,
    Table,
    RouterLink,
    Tabs,
    TranslocoPipe,
    ActiveFilters,
    ListFilters,
    ListRows,
    ListToolbar,
    ListResultAlert,
  ],
  templateUrl: './admin-comments.html',
  styleUrl: './admin-comments.scss',
})
export class AdminComments {
  protected readonly session = inject(AdminSession);
  protected readonly modules = inject(ModuleState);
  private readonly api = inject(AdminCommentsApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly text = inject(TranslocoService);
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly locale = injectLocale();
  private readonly language = toSignal(this.text.langChanges$);
  private readonly params = toSignal(this.route.paramMap, { requireSync: true });
  private readonly queryParams = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly id = computed(() => this.params().get('id'));
  protected readonly views: readonly CommentView[] = [
    'pending',
    'approved',
    'spam',
    'trash',
    'all',
  ];
  protected readonly view = computed(
    () =>
      this.views.find(view => view === this.queryParams().get('view')) ??
      (this.queryParams().has('customer') ? 'all' : 'pending'),
  );
  protected readonly pageSize = 20;
  protected readonly query = computed<ApiParams>(() => ({
    view: this.view(),
    ...customerFilter(this.queryParams()),
    search: this.queryParams().get('search') ?? '',
    language: this.queryParams().get('language') ?? '',
    author: this.queryParams().get('author') ?? '',
    post: this.queryParams().get('post') ?? '',
    page: this.queryParams().get('page') ?? '1',
    pageSize: this.pageSize,
  }));
  private readonly access = computed(() =>
    this.session.me()?.contentModel === 'v4' && this.session.can('comments.read')
      ? this.session.me()
      : null,
  );
  protected readonly page = listResource(
    {
      params: () =>
        this.access() !== null && this.id() === null
          ? { query: this.query(), account: this.access() }
          : undefined,
      stream: ({ params }) => this.api.list(params.query),
    },
    { entries: answer => answer.items.length },
  );
  protected readonly detail = rxResource({
    params: () =>
      this.access() !== null && this.id() !== null
        ? { id: this.id() ?? '', account: this.access() }
        : undefined,
    stream: ({ params }) => this.api.detail(params.id),
  });
  protected readonly current = computed(() =>
    this.detail.hasValue() ? this.detail.value().comment : undefined,
  );
  protected readonly actions = new CommentActions(
    () => {
      if (this.id() === null) return this.page.current()?.items;
      const row = this.current();
      return row === undefined || this.detail.isLoading() || this.detail.error()
        ? undefined
        : [row];
    },
    () => JSON.stringify([this.id(), this.query(), this.session.generation()]),
    () => {
      this.refresh();
    },
    () => this.id() === null,
  );
  protected readonly changedLabel = computed(() => changedLabelOf(this.actions.action()));
  private readonly toolbar = viewChild<ListToolbar<CommentAction>>(ListToolbar);
  protected readonly selectedTab = computed(() => this.views.indexOf(this.view()));
  protected readonly list = computed(() =>
    commentRows(this.page.hasValue() ? this.page.value().items : [], key => this.t(key)),
  );
  protected readonly columns = computed(() => commentColumns(this.view(), key => this.t(key)));
  protected readonly languages = computed<SelectOption[]>(() => [
    { value: '', label: this.t('allLanguages') },
    ...SUPPORTED_LOCALES.map(value => ({
      value,
      label: new Intl.DisplayNames([this.locale()], { type: 'language' }).of(value) ?? value,
    })),
  ]);
  protected readonly authors = computed<SelectOption[]>(() =>
    ['', 'guest', 'customer', 'team'].map(value => ({
      value,
      label: this.t(value === '' ? 'allAuthors' : 'kind.' + value),
    })),
  );
  protected readonly bulkActions = computed(() => [
    ...new Set(
      (this.page.hasValue() ? this.page.value().items : []).flatMap(row =>
        this.actions.allowed(row),
      ),
    ),
  ]);
  protected readonly bulkChoices = computed(() => {
    this.language();
    return this.bulkActions().map(
      (action): ListAction<CommentAction> => ({
        id: action,
        label: this.text.translate(commentActionKey(action)),
        ...(action === 'trash' || action === 'delete' ? REMOVES : {}),
      }),
    );
  });
  protected readonly postLabel = computed(() => {
    const row = this.page.hasValue() ? this.page.value().items[0] : undefined;
    return row?.postTitle ?? this.t('postGone');
  });
  protected readonly activeFilters = computed<readonly ActiveFilter[]>(() => {
    const query = this.query();
    return [
      ...searchChip('search', this.t('search'), String(query['search'])),
      ...choiceChip('language', this.t('language'), this.languages(), String(query['language'])),
      ...choiceChip('author', this.t('author'), this.authors(), String(query['author'])),
      // the post comes from its own page and has no field here
      ...(query['post']
        ? [{ key: 'post', name: this.t('post'), label: this.postLabel(), wide: true }]
        : []),
    ];
  });
  protected readonly reply = new CommentReply(this.current, () => this.refresh());

  constructor() {
    effect(() => {
      this.id();
      this.session.me();
      this.reply.reset();
    });
    afterRenderEffect(() => {
      const target = this.actions.focusTarget();
      if (target === null || this.page.isLoading() || this.detail.isLoading()) return;
      this.actions.focusTarget.set(null);
      if (this.actions.person.goneOn()) return;
      if (target === 'result') {
        this.toolbar()?.focusSelection();
        return;
      }
      const root = this.root.nativeElement;
      const next = Array.from(root.querySelectorAll<HTMLElement>('[data-comment-id]')).find(
        // The list is there twice, as a table and as cards, and only one of them is in sight.
        element => element.dataset['commentId'] === target && element.checkVisibility?.() !== false,
      );
      (next ?? root.querySelector<HTMLElement>('.count-line, .back button'))?.focus();
    });
  }

  protected t(key: string): string {
    this.language();
    return this.text.translate(
      key === 'status.trash' ? 'admin.trash.label' : 'admin.comments.' + key,
    );
  }

  protected choose(index: number): void {
    void this.filter('view', this.views[index] ?? 'pending');
  }

  protected async filter(key: string, value: string): Promise<void> {
    await this.router.navigate([], {
      relativeTo: this.route,
      queryParamsHandling: 'merge',
      queryParams: { [key]: value || null, page: null },
    });
  }

  protected async clearFilters(): Promise<void> {
    await this.router.navigate([], {
      relativeTo: this.route,
      queryParamsHandling: 'merge',
      queryParams: {
        customer: null,
        member: null,
        search: null,
        language: null,
        author: null,
        post: null,
        page: null,
      },
    });
  }

  protected item(row: TableRow): AdminComment | undefined {
    return this.page.hasValue()
      ? this.page.value().items.find(item => item.id === row['id'])
      : undefined;
  }

  protected canReply(row: AdminComment): boolean {
    return canReplyToComment(
      row,
      this.session.can('comments.moderate'),
      this.modules.active('comments'),
    );
  }

  protected customerLink(row: AdminComment): readonly string[] | null {
    return customerCommentLink(
      row.accountId,
      this.session.can('customers.read'),
      this.router.config,
    );
  }

  protected actionKey(action: CommentAction): string {
    return commentActionKey(action);
  }

  protected languageName(locale: string): string {
    return new Intl.DisplayNames([this.locale()], { type: 'language' }).of(locale) ?? locale;
  }

  protected openList(): void {
    void this.router.navigate(['/comments'], { queryParams: this.query() });
  }

  protected openPost(id: string): void {
    void this.router.navigate(['/content/pages', id]);
  }

  protected openComment(id: string): void {
    void this.router.navigate(['/comments', id], { queryParams: this.query() });
  }

  protected refresh(): void {
    if (this.id() === null) this.page.reload();
    else this.detail.reload();
  }

  protected retry(): void {
    void this.refresh();
  }
}
