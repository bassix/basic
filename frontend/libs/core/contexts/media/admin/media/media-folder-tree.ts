import { type CdkDragEnd, type CdkDragMove, DragDropModule } from '@angular/cdk/drag-drop';
import { CdkTreeModule } from '@angular/cdk/tree';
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
  output,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MediaAdminApi, type MediaFolder, type MediaFolderMove } from '@basic/api';
import { DragHandle, Icon, MenuButton, Pagination, type PaginationChange } from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { MEDIA_LIST_PROFILE } from '../../../../features/admin-layout/admin-list-state';

import { type FolderActionRequest, MEDIA_FOLDER_ACTIONS } from './media-data';
import { MediaPreferences } from './media-preferences';

interface Branch {
  readonly items: readonly MediaFolder[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
  readonly loading: boolean;
  readonly error: boolean;
}
interface FolderNode {
  readonly id: string;
  readonly name: string;
  readonly kind: 'folder' | 'loading' | 'error' | 'pages';
  readonly parent: string;
  readonly children: FolderNode[];
  readonly indent: number;
  readonly branch?: Branch;
  readonly empty?: boolean;
  readonly folder?: MediaFolder;
}
export interface FolderTreeMove {
  readonly id: string;
  readonly change: MediaFolderMove;
}

@Component({
  selector: 'bx-media-folder-tree',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkTreeModule, DragDropModule, DragHandle, Icon, MenuButton, Pagination, TranslocoPipe],
  templateUrl: './media-folder-tree.html',
  styleUrl: './media-folder-tree.scss',
  host: { '(focusin)': 'cancelFocusRestoration()' },
})
export class MediaFolderTree {
  public readonly current = input<MediaFolder | null>(null);
  public readonly selectedId = input<string | null>(null);
  public readonly active = input(true);
  public readonly revision = input(0);
  public readonly draggable = input(false);
  public readonly busy = input(false);
  public readonly permissions = input<readonly string[]>([]);
  public readonly userId = input('');
  public readonly paginationLayout = input<'measured' | 'stacked'>('measured');
  protected readonly profile = MEDIA_LIST_PROFILE;
  private readonly preferences = inject(MediaPreferences);
  protected readonly size = linkedSignal(() => this.preferences.readFolderPageSize(this.userId()));
  private account: string | undefined;
  private pageFocus: { element: HTMLElement; parent: string } | null = null;
  public readonly actionRequested = output<FolderActionRequest>();
  protected readonly folderActions = MEDIA_FOLDER_ACTIONS;
  protected readonly rovingId = signal('root');
  public readonly requested = output<string | null>();
  public readonly moveRequested = output<FolderTreeMove>();
  private readonly api = inject(MediaAdminApi);
  private readonly destroy = inject(DestroyRef);
  private readonly text = inject(TranslocoService);
  private readonly lang = toSignal(this.text.langChanges$);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private focusAfterRefresh: readonly string[] = [];
  private dropFocusFallback: string | null = null;
  private expandTimer: ReturnType<typeof setTimeout> | undefined;
  protected readonly dropTarget = signal<{
    readonly id: string;
    readonly name: string;
    readonly position: MediaFolderMove['position'];
  } | null>(null);
  private readonly branches = signal<ReadonlyMap<string, Branch>>(new Map());
  private readonly requests = new Map<string, number>();
  protected readonly expanded = signal<ReadonlySet<string>>(new Set(['root']));
  protected readonly children = (node: FolderNode): FolderNode[] => node.children;
  protected readonly key = (node: FolderNode): string => node.id;
  protected readonly track = (_index: number, node: FolderNode): string => node.id;
  protected readonly nodes = computed(() => {
    this.lang();
    const branches = this.branches();
    const path = this.current()?.breadcrumbs ?? [];
    const build = (
      id: string,
      name: string,
      ancestors: ReadonlySet<string>,
      folder?: MediaFolder,
    ): FolderNode => {
      // Keep deep paths usable on narrow screens; CDK still exposes the full semantic aria-level.
      const indent = Math.min(ancestors.size, 6);
      if (ancestors.has(id)) return { id, name, kind: 'folder', parent: id, children: [], indent };
      const seen = new Set(ancestors).add(id);
      const branch = branches.get(id);
      const rows: { id: string; name: string; folder?: MediaFolder }[] = [
        ...(branch?.items ?? []),
      ].map(folder => ({ id: folder.id, name: folder.name, folder }));
      const at = id === 'root' ? -1 : path.findIndex(crumb => crumb.id === id);
      const next = path[at + 1];
      if ((id === 'root' || at >= 0) && next && !rows.some(row => row.id === next.id))
        rows.push(next);
      const children = rows.map(row => build(row.id, row.name, seen, row.folder));
      const empty = !!branch && !branch.loading && !branch.error && children.length === 0;
      const status = branch?.loading ? 'loading' : branch?.error ? 'error' : null;
      if (status)
        children.push({
          id: `${id}:${status}`,
          name: this.text.translate(`media.tree.${status === 'error' ? 'error' : 'loading'}`),
          kind: status,
          parent: id,
          children: [],
          indent: Math.min(ancestors.size + 1, 6),
        });
      if (branch && branch.total > MEDIA_LIST_PROFILE.defaultSize)
        children.push({
          id: `${id}:pages`,
          name,
          kind: 'pages',
          parent: id,
          branch,
          children: [],
          indent: Math.min(ancestors.size + 1, 6),
        });
      return { id, name, kind: 'folder', parent: id, children, empty, folder, indent };
    };
    return [build('root', this.text.translate('media.root'), new Set())];
  });
  constructor() {
    this.destroy.onDestroy(() => clearTimeout(this.expandTimer));
    effect(() => {
      this.revision();
      this.size();
      const account = this.userId();
      untracked(() => {
        const changedAccount = this.account !== account;
        this.account = account;
        if (changedAccount)
          this.expanded.set(
            new Set([
              'root',
              ...(this.current()
                ?.breadcrumbs.slice(0, -1)
                .map(row => row.id) ?? []),
            ]),
          );
        const focused = this.document.activeElement?.closest<HTMLElement>('[data-folder-id]');
        this.focusAfterRefresh =
          focused && this.host.nativeElement.contains(focused)
            ? [
                focused.dataset['folderId'] ?? 'root',
                ...(this.dropFocusFallback ? [this.dropFocusFallback] : []),
                'root',
              ]
            : [];
        this.dropFocusFallback = null;
        for (const [key, request] of this.requests) this.requests.set(key, request + 1);
        this.branches.update(
          branches =>
            new Map(
              [...branches].flatMap(([id, branch]) =>
                !changedAccount && this.expanded().has(id)
                  ? [[id, { ...branch, items: [], page: 1, loading: true, error: false }] as const]
                  : [],
              ),
            ),
        );
        for (const key of new Set(['root', ...this.expanded()])) void this.load(key, 1, true);
      });
    });
    effect(() => {
      const path = this.current()?.breadcrumbs ?? [];
      untracked(() => {
        this.expanded.update(value => new Set([...value, ...path.slice(0, -1).map(row => row.id)]));
        for (const crumb of path.slice(0, -1)) void this.load(crumb.id);
      });
    });
  }
  public folder(id: string): MediaFolder | undefined {
    return this.findNode(id)?.folder;
  }
  /** A dialog may outlive its row. Restore by identity after the confirmed branch reads. */
  public restoreActionFocus(id: string, parentId: string | null): void {
    this.focusAfterRefresh = [id, parentId ?? 'root', 'root'];
    this.restoreFocus();
  }
  protected dragMoved(event: CdkDragMove<FolderNode>): void {
    const source = event.source.data.folder;
    const point = event.pointerPosition;
    const element = this.document
      .elementsFromPoint(point.x, point.y)
      .find(
        element =>
          this.host.nativeElement.contains(element) && !element.closest('.cdk-drag-preview'),
      )
      ?.closest<HTMLElement>('[data-folder-id]');
    const target = element ? this.findNode(element.dataset['folderId'] ?? '') : null;
    if (
      !source ||
      !element ||
      !target ||
      target.id === source.id ||
      target.folder?.breadcrumbs.some(crumb => crumb.id === source.id)
    ) {
      this.clearDrop();
      return;
    }
    const bounds = element.getBoundingClientRect();
    const fraction = (point.y - bounds.top) / bounds.height;
    const position =
      target.id === 'root'
        ? 'inside'
        : fraction < 0.25
          ? 'before'
          : fraction > 0.75
            ? 'after'
            : 'inside';
    if (this.dropTarget()?.id === target.id && this.dropTarget()?.position === position) return;
    clearTimeout(this.expandTimer);
    this.dropTarget.set({ id: target.id, name: target.name, position });
    if (position === 'inside' && !this.expanded().has(target.id) && this.expandable(target)) {
      this.expandTimer = setTimeout(() => this.expansion(target, true), 600);
    }
  }
  protected dragEnded(event: CdkDragEnd<FolderNode>): void {
    const target = this.dropTarget();
    const folder = event.source.data.folder;
    this.clearDrop();
    event.source.reset();
    if (this.draggable() && !this.busy() && target && folder) {
      this.dropFocusFallback = target.id;
      this.focusParent(folder.id);
      this.moveRequested.emit({
        id: folder.id,
        change: {
          revision: folder.revision,
          targetId: target.id === 'root' ? null : target.id,
          position: target.position,
        },
      });
    }
  }
  private clearDrop(): void {
    clearTimeout(this.expandTimer);
    this.dropTarget.set(null);
  }
  private findNode(id: string, nodes = this.nodes()): FolderNode | null {
    for (const node of nodes) {
      if (node.id === id) return node;
      const child = this.findNode(id, node.children);
      if (child) return child;
    }
    return null;
  }
  protected expandable(node: FolderNode): boolean {
    if (node.kind !== 'folder') return false;
    if (node.folder?.hasChildren === false && !node.children.some(child => child.kind === 'folder'))
      return false;
    const branch = this.branches().get(node.id);
    return (
      !branch ||
      branch.loading ||
      branch.error ||
      branch.items.length > 0 ||
      node.children.some(child => child.kind === 'folder')
    );
  }
  protected expansion(node: FolderNode, open: boolean): void {
    this.expanded.update(value => {
      const next = new Set(value);
      if (open) next.add(node.id);
      else next.delete(node.id);
      return next;
    });
    if (open) void this.load(node.id);
  }
  protected activate(node: FolderNode): void {
    if (node.kind === 'folder') this.requested.emit(node.id === 'root' ? null : node.id);
    if (node.kind === 'error') {
      this.focusParent(node.parent);
      void this.load(node.parent, this.branches().get(node.parent)?.page ?? 1, true);
    }
  }
  protected paginate(node: FolderNode, change: PaginationChange): void {
    const active = this.document.activeElement;
    if (active instanceof HTMLElement && this.host.nativeElement.contains(active))
      this.pageFocus = { element: active, parent: node.parent };
    if (change.size !== this.size()) {
      if (this.userId()) this.preferences.writeFolderPageSize(this.userId(), change.size);
      else this.size.set(change.size);
    } else void this.load(node.parent, change.page, true);
  }
  private restorePageFocus(): void {
    const intent = this.pageFocus;
    // A size change reloads every expanded branch and an ancestor's reload removes the footer's row.
    // Wait until the whole tree has loaded, in whatever order the replies came, so the footer is rendered.
    if (!intent || [...this.branches().values()].some(branch => branch.loading)) return;
    afterNextRender(
      () => {
        const footer = [
          ...this.host.nativeElement.querySelectorAll<HTMLElement>('[data-branch]'),
        ].find(row => row.dataset['branch'] === intent.parent);
        const active = this.document.activeElement;
        const fallback =
          active?.closest('bx-pagination') === footer &&
          active?.matches('.fallback, .page-status, [aria-current="page"]');
        if (active !== this.document.body && active !== intent.element && !fallback) {
          this.pageFocus = null;
          return;
        }
        if (
          !intent.element.isConnected ||
          intent.element.matches(':disabled, [aria-disabled="true"]')
        ) {
          const control =
            intent.element instanceof HTMLSelectElement
              ? footer?.querySelector<HTMLSelectElement>('select:not(:disabled)')
              : [...(footer?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
                  button =>
                    !button.disabled &&
                    button.getAttribute('aria-disabled') !== 'true' &&
                    button.textContent === intent.element.textContent &&
                    button.getAttribute('aria-label') === intent.element.getAttribute('aria-label'),
                );
          if (control) control.focus({ preventScroll: true });
          else {
            const first = this.branches().get(intent.parent)?.items[0];
            this.focusParent(first?.id ?? intent.parent);
          }
        }
        this.pageFocus = null;
      },
      { injector: this.injector },
    );
  }
  private focusParent(id: string): void {
    this.host.nativeElement
      .querySelector<HTMLElement>(`[data-folder-id="${id}"]`)
      ?.focus({ preventScroll: true });
  }
  protected cancelFocusRestoration(): void {
    this.focusAfterRefresh = [];
  }
  private restoreFocus(): void {
    if (
      !this.focusAfterRefresh.length ||
      [...this.branches().values()].some(branch => branch.loading)
    )
      return;
    afterNextRender(
      () => {
        const active = this.document.activeElement;
        if (
          active &&
          active !== this.document.body &&
          !this.host.nativeElement.contains(active) &&
          !active.closest('dialog:not([open])')
        ) {
          this.focusAfterRefresh = [];
          return;
        }
        for (const id of this.focusAfterRefresh) {
          if (this.host.nativeElement.querySelector(`[data-folder-id="${id}"]`)) {
            this.focusParent(id);
            this.focusAfterRefresh = [];
            break;
          }
        }
      },
      { injector: this.injector },
    );
  }
  private async load(id: string, page = 1, force = false, recovered = false): Promise<void> {
    const previous = this.branches().get(id);
    if (!force && previous) return;
    const request = (this.requests.get(id) ?? 0) + 1;
    this.requests.set(id, request);
    this.branches.update(value =>
      new Map(value).set(id, {
        items: previous?.items ?? [],
        page,
        total: previous?.total ?? 0,
        pages: previous?.pages ?? 1,
        loading: true,
        error: false,
      }),
    );
    const size = this.size();
    const account = this.userId();
    const revision = this.revision();
    const valid = (): boolean =>
      !this.destroy.destroyed &&
      this.requests.get(id) === request &&
      size === this.size() &&
      account === this.userId() &&
      revision === this.revision();
    try {
      const result = await firstValueFrom(
        this.api
          .folders({ folder: id, scope: 'folder', page, limit: size })
          .pipe(takeUntilDestroyed(this.destroy)),
      );
      if (!valid()) return;
      const last = Math.max(1, Math.ceil(result.total / size));
      if (page > last) {
        if (recovered) throw new Error('Unstable folder page');
        await this.load(id, last, true, true);
        return;
      }
      this.branches.update(value =>
        new Map(value).set(id, { ...result, loading: false, error: false }),
      );
      this.restoreFocus();
      this.restorePageFocus();
    } catch {
      if (!valid()) return;
      this.branches.update(value =>
        new Map(value).set(id, {
          items: previous?.items ?? [],
          page,
          total: previous?.total ?? 0,
          pages: previous?.pages ?? 1,
          loading: false,
          error: true,
        }),
      );
      this.restoreFocus();
      this.restorePageFocus();
    }
  }
}
