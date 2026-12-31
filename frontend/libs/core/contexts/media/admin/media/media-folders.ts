import { DOCUMENT } from '@angular/common';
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
  untracked,
  viewChild,
} from '@angular/core';
import { rxResource, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { disabled, FormField, form } from '@angular/forms/signals';
import {
  MediaAdminApi,
  type MediaFolder,
  type MediaFolderDeletion,
  type MediaFolderMove,
  toApiError,
} from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Button,
  Dialog,
  FormFieldWrapper,
  Icon,
  Input,
  MenuButton,
  Pagination,
  type PaginationChange,
  SearchField,
  Select,
  ToastService,
} from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, map, type Observable, Subject, takeUntil } from 'rxjs';

import { MEDIA_LIST_PROFILE } from '../../../../features/admin-layout/admin-list-state';
import {
  AdminSaveFailure,
  adminMutation,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';

import { MEDIA_FOLDER_ACTIONS, type MediaFolderAction, mediaError } from './media-data';
import { type FolderTreeMove, MediaFolderTree } from './media-folder-tree';
import { MediaPreferences } from './media-preferences';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminSaveRecovery,
    Alert,
    Button,
    Dialog,
    FormField,
    FormFieldWrapper,
    Icon,
    Input,
    MenuButton,
    Pagination,
    MediaFolderTree,
    SearchField,
    Select,
    TranslocoPipe,
  ],
  selector: 'bx-media-folders',
  templateUrl: './media-folders.html',
  styleUrls: ['./media-folders.scss', './media-usages.scss'],
})
export class MediaFolders {
  protected readonly saveFailure = new AdminSaveFailure();
  public readonly folderId = model<string | null>(null);
  public readonly permissions = input<readonly string[]>([]);
  public readonly manage = input(true);
  public readonly changed = output<void>();
  public readonly controlled = input(false);
  public readonly requested = output<string | null>();
  public readonly tree = input(false);
  public readonly active = input(true);
  public readonly userId = input('');
  public readonly paginationLayout = input<'measured' | 'stacked'>('measured');
  private readonly preferences = inject(MediaPreferences);
  protected readonly size = linkedSignal(() => this.preferences.readFolderPageSize(this.userId()));
  protected readonly profile = MEDIA_LIST_PROFILE;
  // Changing params also cancels an older in-flight resource; reload() alone cannot do that.
  protected readonly treeRevision = signal(0);
  private readonly destroy = inject(DestroyRef);
  private readonly api = inject(MediaAdminApi);
  private readonly toasts = inject(ToastService);
  private readonly text = inject(TranslocoService);
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly folderTree = viewChild(MediaFolderTree);
  protected readonly folderActions = MEDIA_FOLDER_ACTIONS;
  protected readonly actionPermissions = computed(() =>
    this.manage()
      ? this.permissions().filter(value => ['media.update', 'media.delete'].includes(value))
      : [],
  );
  private actionVersion = 0;
  private readonly actionCancelled = new Subject<void>();
  private unresolved: {
    action: MediaFolderAction;
    id: string;
    element: HTMLElement | null;
  } | null = null;
  private opener: { element: HTMLElement | null; id: string; parentId: string | null } | null =
    null;
  private focusElsewhere: HTMLElement | null = null;
  private searchVersion = 0;
  private navigation: { id: string | null; searchVersion: number } | null = null;
  protected readonly query = signal('');
  protected readonly page = linkedSignal({
    source: () => JSON.stringify([this.userId(), this.folderId(), this.query(), this.size()]),
    computation: () => 1,
  });
  private recovery: string | null = null;
  private pageFocus: HTMLElement | null = null;
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly editing = signal<MediaFolder | 'new' | null>(null);
  protected readonly name = form(signal({ name: '' }), path => {
    disabled(path, () => this.busy());
  });
  protected readonly deleting = signal<MediaFolder | null>(null);
  protected readonly moving = signal<MediaFolder | null>(null);
  protected readonly moveTarget = signal<string | null>(null);
  protected readonly movePosition = signal<MediaFolderMove['position']>('inside');
  protected readonly moveDestination = rxResource({
    params: () => {
      const id = this.moving() ? this.moveTarget() : null;
      return id ? { id, revision: this.treeRevision(), account: this.userId() } : undefined;
    },
    stream: ({ params }) => this.api.folder(params.id),
  });
  protected readonly movePositions = computed(() =>
    (this.moveTarget() === null ? ['inside'] : ['inside', 'before', 'after']).map(value => ({
      value,
      label: this.text.translate(`media.folderMove.${value}`),
    })),
  );
  protected readonly invalidMove = computed(() => {
    const source = this.moving();
    return (
      !source ||
      (this.moveTarget() !== null &&
        (!this.moveDestination.hasValue() ||
          this.moveDestination.value().breadcrumbs.some(crumb => crumb.id === source.id)))
    );
  });
  protected readonly preview = signal<MediaFolderDeletion | undefined>(undefined);
  protected readonly current = rxResource({
    params: () => {
      const id = this.folderId();
      return id ? { id, revision: this.treeRevision(), account: this.userId() } : undefined;
    },
    stream: ({ params }) => this.api.folder(params.id),
  });
  protected readonly folders = rxResource({
    params: () =>
      this.tree() && !this.query()
        ? undefined
        : {
            query: {
              folder: this.folderId() ?? 'root',
              scope: this.query() ? ('all' as const) : ('folder' as const),
              q: this.query(),
              page: this.page(),
              limit: this.size(),
            },
            revision: this.treeRevision(),
            account: this.userId(),
          },
    stream: ({ params }) =>
      this.api.folders(params.query).pipe(
        map(result => {
          if (
            result.page > Math.max(1, Math.ceil(result.total / params.query.limit)) &&
            this.recovery === JSON.stringify(params)
          )
            throw new Error('Unstable folder page');
          return result;
        }),
      ),
  });
  protected readonly footerTotal = linkedSignal({
    source: () => ({
      context: JSON.stringify([this.userId(), this.folderId(), this.query()]),
      total: this.folders.hasValue() ? this.folders.value().total : undefined,
    }),
    computation: (next, previous): number =>
      next.total ?? (next.context === previous?.source.context ? previous.value : 0),
  });
  protected readonly folderState = computed(() =>
    this.folders.error() ? 'error' : this.visibleFolders() ? 'success' : 'loading',
  );
  protected readonly visibleFolders = computed(() =>
    this.folders.hasValue() &&
    !this.folders.isLoading() &&
    this.page() <= Math.max(1, Math.ceil(this.folders.value().total / this.size()))
      ? this.folders.value()
      : undefined,
  );
  protected readonly crumbs = computed(() =>
    this.current.hasValue() ? this.current.value().breadcrumbs : [],
  );
  private readonly dialogContext = computed(() =>
    JSON.stringify([this.userId(), this.permissions(), this.manage(), this.folderId()]),
  );
  constructor() {
    effect(() => {
      const result = this.folders.hasValue() ? this.folders.value() : undefined;
      if (!result || this.folders.isLoading()) {
        if (this.folders.error()) this.restorePageFocus();
        return;
      }
      const last = Math.max(1, Math.ceil(result.total / this.size()));
      if (this.page() > last) {
        untracked(() => {
          this.recovery = JSON.stringify({
            query: {
              folder: this.folderId() ?? 'root',
              scope: this.query() ? 'all' : 'folder',
              q: this.query(),
              page: last,
              limit: this.size(),
            },
            revision: this.treeRevision(),
            account: this.userId(),
          });
          this.page.set(last);
        });
      } else this.restorePageFocus();
    });
    effect(() => {
      this.dialogContext();
      untracked(() => {
        this.invalidateAction();
        this.unresolved = null;
        this.editing.set(null);
        this.moving.set(null);
        this.deleting.set(null);
      });
    });
    effect(() => {
      const id = this.folderId();
      // Controlled navigation can finish after the operator has entered a new search.
      if (this.navigation?.id !== id || this.navigation.searchVersion === this.searchVersion)
        this.query.set('');
      this.navigation = null;
      this.page.set(1);
    });
  }
  public async folderAction(action: MediaFolderAction, id = this.folderId()): Promise<void> {
    const permission = action === 'delete' ? 'media.delete' : 'media.update';
    if (!id || id === 'root' || !this.can(permission) || this.busy()) return;
    const version = this.invalidateAction();
    const context = this.actionContext();
    const active = this.document.activeElement;
    const element =
      active instanceof HTMLElement
        ? (active.closest('bx-menu-button')?.querySelector<HTMLButtonElement>('.trigger') ?? active)
        : null;
    const valid = (): boolean =>
      !this.destroy.destroyed &&
      version === this.actionVersion &&
      context === this.actionContext() &&
      this.can(permission) &&
      !this.busy();
    try {
      const loaded =
        this.folderTree()?.folder(id) ??
        (this.folders.hasValue()
          ? this.folders.value().items.find(row => row.id === id)
          : undefined) ??
        (this.current.hasValue() && this.current.value().id === id
          ? this.current.value()
          : undefined);
      const folder = loaded ?? (await this.result(this.api.folder(id), true));
      if (!valid()) return;
      if (folder.id !== id) throw new Error('Mismatched folder metadata');
      if (
        !loaded &&
        this.document.activeElement !== active &&
        this.document.activeElement !== element &&
        this.document.activeElement !== this.document.body
      )
        return;
      const original = this.unresolved?.id === id ? this.unresolved.element : element;
      this.unresolved = null;
      this.opener = { element: original, id, parentId: folder.parentId };
      this.focusElsewhere = null;
      // The menu closes before the dialog render, so Dialog records its surviving trigger as opener.
      if (action === 'move') this.askMove(folder);
      else if (action === 'rename') this.edit(folder);
      else await this.askDelete(folder);
    } catch (error: unknown) {
      if (!valid()) return;
      this.unresolved = { action, id, element };
      this.error.set(mediaError(error, 'folders'));
    }
  }
  private invalidateAction(): number {
    this.actionVersion++;
    this.actionCancelled.next();
    return this.actionVersion;
  }
  private actionContext(): string {
    return JSON.stringify([
      this.userId(),
      this.folderId(),
      this.permissions(),
      this.manage(),
      this.treeRevision(),
    ]);
  }
  protected dialogClosed(): void {
    const opener = this.opener;
    if (!opener || this.editing() || this.moving() || this.deleting()) return;
    this.opener = null;
    const elsewhere = this.focusElsewhere;
    this.focusElsewhere = null;
    afterNextRender(
      () => {
        const active = this.document.activeElement;
        if (
          active &&
          active !== this.document.body &&
          active !== opener.element &&
          !active.closest('dialog')
        )
          return;
        if (elsewhere?.isConnected) elsewhere.focus({ preventScroll: true });
        else if (opener.element?.isConnected) opener.element.focus({ preventScroll: true });
        else if (this.tree() && !this.query())
          this.folderTree()?.restoreActionFocus(opener.id, opener.parentId);
        else this.host.nativeElement.querySelector<HTMLInputElement>('input[type=search]')?.focus();
      },
      { injector: this.injector },
    );
  }
  protected can(action: string): boolean {
    return this.manage() && this.permissions().includes(action);
  }
  protected navigate(id: string | null): void {
    if (this.controlled()) {
      this.navigation = { id, searchVersion: this.searchVersion };
      this.requested.emit(id);
      return;
    }
    this.folderId.set(id);
    this.query.set('');
    this.page.set(1);
  }
  protected paginate(change: PaginationChange): void {
    const active = this.document.activeElement;
    this.pageFocus = active instanceof HTMLElement ? active : null;
    this.recovery = null;
    if (change.size !== this.size()) {
      if (this.userId()) this.preferences.writeFolderPageSize(this.userId(), change.size);
      else this.size.set(change.size);
    } else this.page.set(change.page);
  }
  private restorePageFocus(): void {
    const control = this.pageFocus;
    if (!control) return;
    afterNextRender(
      () => {
        this.pageFocus = null;
        const active = this.document.activeElement;
        const footer = this.host.nativeElement.querySelector(':scope > bx-pagination');
        const fallback =
          active?.closest('bx-pagination') === footer &&
          active?.matches('.fallback, .page-status, [aria-current="page"]');
        if (active !== this.document.body && active !== control && !fallback) return;
        if (!control.isConnected || control.matches(':disabled, [aria-disabled="true"]')) {
          const replacement = [
            ...(footer?.querySelectorAll<HTMLButtonElement>('button') ?? []),
          ].find(
            button =>
              !button.disabled &&
              button.getAttribute('aria-disabled') !== 'true' &&
              button.textContent === control.textContent &&
              button.getAttribute('aria-label') === control.getAttribute('aria-label'),
          );
          (
            replacement ??
            this.host.nativeElement.querySelector<HTMLElement>(
              '.folders .folder-name button, input[type=search]',
            )
          )?.focus({ preventScroll: true });
        }
      },
      { injector: this.injector },
    );
  }
  protected search(q: string): void {
    this.searchVersion++;
    this.query.set(q.slice(0, 200));
    this.page.set(1);
  }
  protected edit(folder: MediaFolder | 'new'): void {
    if (!this.can('media.update') || this.busy()) return;
    if (folder === 'new') {
      this.invalidateAction();
      this.opener = null;
      this.unresolved = null;
    }
    this.editing.set(folder);
    this.saveFailure.clear();
    this.name().reset({ name: folder === 'new' ? '' : folder.name });
    this.error.set('');
  }
  protected async save(): Promise<void> {
    const folder = this.editing();
    const name = this.name().value().name.trim();
    if (!folder || !this.can('media.update') || this.busy()) return;
    this.begin();
    if (!name || [...name].length > 100) {
      this.error.set('media.folderInvalid');
      return;
    }
    await this.run(
      async () => {
        await this.result(
          folder === 'new'
            ? adminMutation(this.api.createFolder(name, this.folderId()), {
                failure: this.saveFailure,
                retry: () => this.save(),
              })
            : adminMutation(this.api.renameFolder(folder.id, folder.version, name), {
                failure: this.saveFailure,
                retry: () => this.save(),
              }),
        );
        if (this.editing() === folder) this.editing.set(null);
        this.notice.set(folder === 'new' ? 'media.folderCreated' : 'media.folderRenamed');
      },
      () => this.save(),
    );
  }
  protected async askDelete(folder: MediaFolder): Promise<void> {
    if (!this.can('media.delete') || this.busy()) return;
    this.deleting.set(folder);
    this.preview.set(undefined);
    this.error.set('');
    // A menu opened in this render can finish its own focus callback after the dialog opens.
    afterNextRender(
      () => {
        if (this.deleting() !== folder) return;
        const active = this.document.activeElement;
        if (active === this.document.body || active?.closest('bx-menu-button'))
          this.host.nativeElement
            .querySelector<HTMLElement>('.cancel-folder-delete button')
            ?.focus();
      },
      { injector: this.injector },
    );
    await this.loadDeletePreview(folder);
  }
  private async loadDeletePreview(folder: MediaFolder): Promise<void> {
    const context = this.actionContext();
    try {
      const preview = await this.result(
        this.api.folderDeletionPreview(folder.id, folder.version),
        true,
      );
      if (this.deleting() !== folder || context !== this.actionContext()) return;
      if (!preview?.contentRevision) throw new Error('Missing deletion preview');
      this.preview.set(preview);
    } catch (error: unknown) {
      if (this.deleting() === folder && context === this.actionContext())
        this.error.set(
          toApiError(error).status === 404
            ? 'media.folderRemoval.missing'
            : mediaError(error, 'folders'),
        );
    }
  }
  protected async reloadMissingFolder(): Promise<void> {
    const missing = this.deleting();
    this.deleting.set(null);
    this.preview.set(undefined);
    if (missing?.id === this.folderId()) this.navigate(null);
    await this.reload();
  }
  protected askMove(folder: MediaFolder): void {
    if (!this.can('media.update') || this.busy()) return;
    this.moving.set(folder);
    this.moveTarget.set(folder.parentId);
    this.movePosition.set('inside');
    this.error.set('');
  }
  protected chooseMoveTarget(id: string | null): void {
    this.moveTarget.set(id);
    if (id === null) this.movePosition.set('inside');
  }
  protected chooseMovePosition(value: string): void {
    if (value === 'before' || value === 'after' || value === 'inside') this.movePosition.set(value);
  }
  protected async move(): Promise<void> {
    const folder = this.moving();
    if (!folder || this.invalidMove() || !this.can('media.update') || this.busy()) return;
    await this.run(async () => {
      await this.result(
        adminMutation(
          this.api.moveFolder(folder.id, {
            revision: folder.revision,
            targetId: this.moveTarget(),
            position: this.movePosition(),
          }),
          'outcome',
        ),
      );
      if (this.moving() === folder) this.moving.set(null);
      this.notice.set('media.folderMove.done');
    });
  }
  protected async dragMove(request: FolderTreeMove): Promise<void> {
    if (!this.can('media.update') || this.busy() || this.query()) return;
    await this.run(async () => {
      await this.result(adminMutation(this.api.moveFolder(request.id, request.change), 'outcome'));
      this.notice.set('media.folderMove.done');
    });
  }
  protected async remove(): Promise<void> {
    const folder = this.deleting();
    if (!folder || !this.can('media.delete') || this.busy()) return;
    const preview = this.preview();
    if (!preview?.contentRevision) return;
    const removesSelection =
      this.folderId() === folder.id || this.crumbs().some(crumb => crumb.id === folder.id);
    await this.run(async () => {
      const result = await this.result(
        adminMutation(
          this.api.removeFolder(folder.id, {
            version: folder.version,
            confirm: true,
            recursive: true,
            contentRevision: preview.contentRevision,
          }),
          'outcome',
        ),
      );
      if (this.deleting() === folder) this.deleting.set(null);
      if (this.opener)
        this.opener = { ...this.opener, id: folder.parentId ?? 'root', element: null };
      this.toasts.show(
        result && (result.folderCount > 1 || result.assetCount + result.trashedCount > 0)
          ? this.text.translate('media.folderRemoval.done', {
              name: folder.name,
              folders: this.text.translate<string>(
                'media.folderRemoval.foldersDone' + (result.folderCount === 1 ? 'One' : 'Many'),
                { count: result.folderCount },
              ),
              files: this.text.translate<string>(
                'media.folderRemoval.filesDone' + (result.assetCount === 1 ? 'One' : 'Many'),
                { count: result.assetCount },
              ),
            })
          : this.text.translate('media.folderDeleted'),
        { kind: 'success', snackbar: true },
      );
      if (removesSelection) this.navigate(folder.parentId);
    });
  }
  protected async reload(): Promise<void> {
    if (this.busy()) return;
    this.recovery = null;
    if (this.unresolved) {
      const { action, id } = this.unresolved;
      await this.folderAction(action, id);
      return;
    }
    const target = this.moving() ?? this.editing() ?? this.deleting();
    const context = this.actionContext();
    const version = this.invalidateAction();
    if (target && target !== 'new') {
      this.busy.set(true);
      try {
        const latest = await this.result(this.api.folder(target.id), true);
        if (version !== this.actionVersion || context !== this.actionContext()) return;
        if (this.moving() === target) this.moving.set(latest);
        else if (this.editing() === target) this.editing.set(latest);
        else if (this.deleting() === target) {
          this.deleting.set(latest);
          this.preview.set(undefined);
        } else return;
        this.error.set('');
      } catch (error: unknown) {
        if (this.destroy.destroyed || context !== this.actionContext()) return;
        this.error.set(mediaError(error, 'folders'));
        return;
      } finally {
        this.busy.set(false);
      }
    }
    this.treeRevision.update(value => value + 1);
    if (!this.moving() && !this.editing() && !this.deleting()) this.error.set('');
    this.changed.emit();
    const deleting = this.deleting();
    if (deleting) await this.loadDeletePreview(deleting);
  }
  private async result<T>(source: Observable<T>, lookup = false): Promise<T> {
    const context = this.actionContext();
    try {
      // Obsolete metadata is cancellable; a sent write must finish even after tree navigation.
      const result = await firstValueFrom(
        (lookup ? source.pipe(takeUntil(this.actionCancelled)) : source).pipe(
          takeUntilDestroyed(this.destroy),
        ),
      );
      if (this.destroy.destroyed || (lookup && context !== this.actionContext()))
        throw new Error('Obsolete folder context');
      const active = this.document.activeElement;
      if (
        context === this.actionContext() &&
        (this.editing() || this.moving() || this.deleting()) &&
        active instanceof HTMLElement &&
        active !== this.document.body &&
        active !== this.opener?.element &&
        !active.closest('dialog')
      )
        this.focusElsewhere = active;
      return result;
    } catch (error: unknown) {
      if (this.destroy.destroyed || (lookup && context !== this.actionContext()))
        throw new Error('Obsolete folder context');
      throw error;
    }
  }
  /** Nothing the attempt before said stays. */
  private begin(): void {
    this.saveFailure.clear();
    this.error.set('');
    this.notice.set('');
  }
  private async run(action: () => Promise<void>, retrySave?: () => Promise<void>): Promise<void> {
    this.begin();
    this.busy.set(true);
    try {
      await action();
      if (this.notice())
        this.toasts.show(this.text.translate(this.notice()), { kind: 'success', snackbar: true });
      this.treeRevision.update(value => value + 1);
      this.changed.emit();
    } catch (error: unknown) {
      if (this.saveFailure.told()) return;
      if (retrySave && this.saveFailure.capture(error, retrySave)) return;
      if (this.destroy.destroyed) return;
      const failure = toApiError(error);
      if (failure.code === 'version_conflict' && this.deleting()) {
        this.deleting.set(null);
        this.preview.set(undefined);
        this.treeRevision.update(value => value + 1);
        this.changed.emit();
      }
      this.error.set(
        failure.code === 'name_conflict'
          ? 'media.folderConflict'
          : failure.status === 422
            ? 'media.folderInvalid'
            : mediaError(error, 'save'),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
