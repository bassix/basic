import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  Injector,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { rxResource, takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { EditorPagesApi, PageAdministrationApi, toApiError } from '@basic/api';
import {
  Alert,
  Button,
  Dialog,
  FormFieldWrapper,
  Pagination,
  SearchField,
  Select,
  Skeleton,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage } from '@basic/features/admin-language';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import {
  adminMutation,
  outcomeUnknown,
} from '../../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { pickLabel } from '../../content/content-data';
import { parentOptions, positionOptions } from '../../content/placement-data';
import { PAGE_LIST_DEFAULT } from '../page-list-data';

/** One creation dialog for Structure and Pages, using the accepted placement fields. */
@Component({
  selector: 'bx-page-create-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Alert,
    Button,
    Dialog,
    FormFieldWrapper,
    Select,
    Skeleton,
    Pagination,
    SearchField,
    TranslocoPipe,
  ],
  templateUrl: './page-create-dialog.html',
  styleUrl: './page-create-dialog.scss',
})
export class PageCreateDialog {
  public readonly fixedPost = input(false);
  public readonly returnQuery = input<Readonly<Record<string, string>>>({});
  protected readonly open = signal(false);
  protected readonly error = signal('');
  protected readonly opening = signal(false);
  protected readonly busy = signal(false);
  protected readonly pinned = signal('');
  protected readonly search = signal('');
  protected readonly query = signal({ search: '', page: 1 });
  protected readonly sourceId = signal('');
  protected readonly failure = signal('');
  private readonly toast = inject(ToastService);
  protected readonly type = linkedSignal<string>(() => (this.fixedPost() ? 'post' : 'page'));
  protected readonly listingType = signal('blog');
  protected readonly root = signal('nav:main');
  protected readonly sourceEntry = signal('');
  protected readonly parent = linkedSignal(() => {
    const entryId = this.sourceEntry();
    if (entryId) {
      const parent = this.placementEntries().find(entry => entry.id === entryId)?.parentId;
      return parent && this.parents().some(option => option.value === parent) ? parent : '';
    }
    if (!this.fixedPost() || this.type() !== 'post') return '';
    const listings = this.parents();
    return listings.length === 1 ? (listings[0]?.value ?? '') : '';
  });
  protected readonly before = signal('');
  private readonly available = signal<readonly string[]>(['page']);
  private readonly injector = inject(Injector);
  private get api(): EditorPagesApi {
    return this.injector.get(EditorPagesApi);
  }
  private readonly session = inject(AdminSession);
  private readonly language = inject(AdminLanguage);
  private readonly text = inject(TranslocoService);
  private readonly lang = toSignal(this.text.langChanges$);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  protected readonly roots = rxResource({
    params: () => (this.open() ? true : undefined),
    stream: () => this.api.roots(),
  });
  protected readonly target = rxResource({
    params: () => (this.open() ? this.root() : undefined),
    stream: ({ params }) => this.api.structure(params),
  });
  protected readonly rootOptions = computed(() =>
    (this.roots.hasValue() ? this.roots.value().items : [])
      .filter(root => root.purpose === 'navigation')
      .map(root => ({ value: root.key, label: pickLabel(root.labels, this.language.locale()) })),
  );
  protected readonly canCopy = computed(
    () =>
      !this.fixedPost() &&
      this.available().includes('page') &&
      this.session.can('page.read') &&
      this.session.can('page.write') &&
      this.session.can('content.read'),
  );
  protected readonly candidates = rxResource({
    params: () =>
      this.open() && this.type() === 'copy' && !this.pinned() && this.canCopy()
        ? { ...this.query(), locale: this.language.locale() }
        : undefined,
    stream: ({ params: { locale, ...query } }) =>
      this.injector
        .get(PageAdministrationApi)
        .list({ ...PAGE_LIST_DEFAULT, ...query, type: 'page' }, locale),
  });
  protected readonly options = computed(() =>
    (this.candidates.hasValue() ? this.candidates.value().items : [])
      .filter(row => row.type === 'page' && !row.trashed)
      .map(row => ({ value: row.id, label: [row.title, row.path].filter(Boolean).join(' ') })),
  );
  protected readonly source = rxResource({
    params: () =>
      this.open() &&
      this.type() === 'copy' &&
      this.canCopy() &&
      this.sourceId() &&
      (!this.sourceEntry() || this.target.hasValue())
        ? { id: this.sourceId(), locale: this.language.locale(), parent: this.parent() || 'top' }
        : undefined,
    stream: ({ params }) => this.api.get(params.id, params.locale, params.parent),
  });
  protected readonly original = computed(() => {
    const page = this.source.hasValue() ? this.source.value() : undefined;
    return page &&
      !this.source.isLoading() &&
      page.id === this.sourceId() &&
      page.type === 'page' &&
      !page.trashed
      ? page
      : undefined;
  });
  protected readonly title = computed(() => {
    const rows = this.original()?.translations ?? [];
    const row = rows.find(item => item.locale === this.language.locale()) ?? rows[0];
    return [row?.title, row?.path].filter(Boolean).join(' ');
  });
  protected readonly needsWrite = computed(
    () =>
      this.original()?.contents.some(row => row.usedOnCount <= 1) &&
      !this.session.can('content.write'),
  );
  protected readonly types = computed(() => {
    this.lang();
    const types = this.available().map(value => ({
      value,
      label: this.text.translate(
        value === 'listing' ? 'admin.page.type.listing' : `admin.pages.area.${value}`,
      ),
    }));
    if (this.canCopy())
      types.push({ value: 'copy', label: this.text.translate('admin.page.list.create.copy') });
    return types;
  });
  protected readonly listingTypes = computed(() => {
    this.lang();
    return ['blog', 'news'].map(value => ({
      value,
      label: this.text.translate(`admin.pages.listing.${value}`),
    }));
  });
  private readonly placementEntries = computed(() => {
    const target = this.target.hasValue() ? this.target.value() : undefined;
    const titles = new Map(target?.pages?.map(page => [page.ownerId, page.labels]));
    return (target?.items ?? []).map(entry => ({
      ...entry,
      labels: { ...titles.get(entry.id), ...entry.labels },
    }));
  });
  protected readonly parents = computed(() => {
    const target = this.target.hasValue() ? this.target.value() : undefined;
    if (this.type() === 'post')
      return (target?.pages ?? [])
        .filter(page => page.type === 'listing')
        .map(page => ({
          value: page.ownerId,
          label: pickLabel(page.labels, this.language.locale()),
        }));
    return parentOptions(
      this.placementEntries(),
      (this.roots.hasValue() ? this.roots.value().items : []).find(
        root => root.key === this.root(),
      ),
      this.language.locale(),
      this.text.translate('admin.pages.area.topLevel'),
    );
  });
  protected readonly positions = computed(() =>
    positionOptions(
      this.placementEntries(),
      this.parent(),
      this.language.locale(),
      this.text.translate('admin.pages.area.positionLast'),
      this.text.translate('admin.pages.area.positionBefore'),
    ),
  );
  protected readonly preview = computed(() => {
    if (this.type() === 'copy') {
      const rows = this.original()?.translations ?? [];
      const row =
        rows.find(item => item.locale === this.language.locale() && item.copyPath) ??
        rows.find(item => item.copyPath);
      if (row?.copyPath) return row.copyPath;
    }
    const target = this.target.hasValue() ? this.target.value() : undefined;
    const page = target?.pages?.find(page => page.ownerId === this.parent());
    const path =
      page?.paths[this.language.locale()] ??
      target?.items.find(entry => entry.id === this.parent())?.address?.paths?.[
        this.language.locale()
      ] ??
      `/${this.language.locale()}`;
    return `${path.replace(/\/$/, '')}/…`;
  });
  protected readonly canCreate = computed(
    () =>
      this.session.can('page.write') &&
      !this.busy() &&
      (this.type() === 'copy'
        ? this.canCopy() &&
          !!this.original() &&
          !this.needsWrite() &&
          !this.failure() &&
          this.rootOptions().some(option => option.value === this.root()) &&
          this.positions().some(option => option.value === this.before())
        : this.available().includes(this.type())) &&
      !this.target.isLoading() &&
      this.target.hasValue() &&
      this.parents().some(option => option.value === this.parent()),
  );
  public async show(root = 'nav:main', parent = '', source = '', sourceEntry = ''): Promise<void> {
    if (
      this.opening() ||
      this.open() ||
      !this.session.can('page.write') ||
      (source && !this.canCopy())
    )
      return;
    this.opening.set(true);
    this.error.set('');
    this.root.set(root);
    this.parent.set(parent);
    this.pinned.set(source);
    this.sourceEntry.set(sourceEntry);
    try {
      const choices = await firstValueFrom(
        this.api.choices('', 1).pipe(takeUntilDestroyed(this.destroy)),
      );
      this.available.set(choices.pageTypes ?? ['page']);
      this.changeType(source ? 'copy' : this.fixedPost() ? 'post' : 'page');
      this.selectSource(source);
      this.listingType.set('blog');
      if (this.fixedPost()) {
        const listings = await firstValueFrom(
          this.injector
            .get(PageAdministrationApi)
            .list({ ...PAGE_LIST_DEFAULT, type: 'listing' }, this.language.locale())
            .pipe(takeUntilDestroyed(this.destroy)),
        );
        if (listings.total === 1) root = listings.items[0]?.root ?? root;
      }
      this.root.set(root);
      this.parent.set(parent);
      this.sourceEntry.set(sourceEntry);
      this.before.set('');
      this.open.set(true);
    } catch (error: unknown) {
      this.error.set(this.readError(error));
    } finally {
      this.opening.set(false);
    }
  }
  protected readError(error: unknown): string {
    return toApiError(error).status === 403 ? 'admin.forbidden.text' : 'admin.pages.area.failed';
  }
  protected changeType(value: string): void {
    const keepPlacement = this.type() === 'page' && value === 'copy';
    this.type.set(value);
    if (!keepPlacement) this.setParent('');
    this.search.set('');
    this.findPages('');
  }
  protected findPages(search: string, page = 1): void {
    this.query.set({ search: search.trim(), page });
    this.selectSource('');
  }
  protected selectSource(id: string): void {
    this.sourceId.set(id);
    this.failure.set('');
  }
  protected refresh(): void {
    this.failure.set('');
    this.source.reload();
    this.target.reload();
    this.roots.reload();
  }
  private async duplicate(): Promise<void> {
    const source = this.original();
    if (!source) return;
    this.busy.set(true);
    try {
      const entry = {
        root: this.root(),
        parentId: this.parent() || null,
        beforeId: this.before() || null,
      };
      const draft = await firstValueFrom(
        adminMutation(this.api.copy(source, entry), 'outcome').pipe(
          takeUntilDestroyed(this.destroy),
        ),
      );
      this.open.set(false);
      this.toast.show(this.text.translate('admin.page.list.create.copied'), { kind: 'success' });
      void this.router.navigate(['/content/pages', draft.id], { queryParams: this.returnQuery() });
    } catch (error: unknown) {
      const { status } = toApiError(error);
      this.failure.set(
        outcomeUnknown(error)
          ? 'admin.page.list.create.unknown'
          : status === 409
            ? 'admin.page.list.create.changed'
            : status === 403
              ? 'admin.forbidden.text'
              : 'admin.page.list.create.failed',
      );
    } finally {
      this.busy.set(false);
    }
  }
  protected offerListing(): boolean {
    return this.available().includes('listing');
  }
  protected createListing(): void {
    this.type.set('listing');
    this.setParent('');
  }
  protected setRoot(root: string): void {
    this.root.set(root);
    this.setParent('');
  }
  protected setParent(parent: string): void {
    this.sourceEntry.set('');
    this.parent.set(parent);
    this.before.set('');
  }
  protected create(): void {
    if (!this.canCreate()) return;
    if (this.type() === 'copy') {
      void this.duplicate();
      return;
    }
    const parentId = this.parent() || null;
    this.open.set(false);
    void this.router.navigate(['/content/pages/new'], {
      queryParams: {
        ...this.returnQuery(),
        root: this.root(),
        parentId,
        ...(this.before() ? { beforeId: this.before() } : {}),
        type: this.type(),
        ...(this.type() === 'listing' ? { listingType: this.listingType() } : {}),
      },
    });
  }
}
