import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ContentAdministrationApi,
  type ContentTrashCheck,
  type PageAction,
  type PageActionItem,
  PageAdministrationApi,
  toApiError,
} from '@basic/api';
import {
  Alert,
  Button,
  Dialog,
  RateLimitNotice,
  RefusalNotice,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage } from '@basic/features/admin-language';
import { confirmPagePaths, PagePathConfirmation } from '@basic/features/admin-layout';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { adminMutation, rateLimitWait } from '../admin-save-recovery/admin-save-failure';
import { type EditorialKind, pageActionKey, pageActionReason } from '../editorial-list-data';
import { PersonWatch } from '../late-focus';

export interface LifecyclePage extends PageActionItem {
  readonly title: string;
  readonly home?: boolean;
  readonly hasDescendants?: boolean;
}
@Component({
  selector: 'bx-page-lifecycle',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, Button, Dialog, PagePathConfirmation, RateLimitNotice, TranslocoPipe],
  templateUrl: './editorial-lifecycle.html',
})
export class PageLifecycle {
  public readonly posts = input(false);
  public readonly kind = input<EditorialKind>('page');
  protected readonly usage = signal<ContentTrashCheck | null>(null);
  private readonly language = inject(AdminLanguage, { optional: true });
  protected canDelete(): boolean {
    return this.session.can(this.kind() + '.delete');
  }
  protected canReadPages(): boolean {
    return this.session.can('page.read');
  }
  protected pages(published = false): string {
    return this.canReadPages()
      ? (this.usage()?.usedOn ?? [])
          .filter(page => !published || page.publishedLanguages.length > 0)
          .map(page => page.title)
          .join(', ')
      : '';
  }
  public readonly changed = output<Exclude<PageAction, 'withdraw'>>();
  public readonly refreshRequested = output<void>();
  /** What the list around it shows; in another view a late focus is given up. */
  public readonly view = input<unknown>();
  public readonly busy = signal(false);
  /** From the choice in the menu to the answer: "Restore" has no dialog, so the person may go on meanwhile. */
  public readonly person = new PersonWatch(() => this.view());
  protected readonly pending = signal<{
    readonly item: LifecyclePage;
    readonly action: Exclude<PageAction, 'withdraw'>;
  } | null>(null);
  protected readonly confirming = signal(false);
  protected readonly collision = signal(false);
  protected readonly refused = signal(false);
  protected readonly error = signal('');
  protected readonly retryAfter = signal<number | null>(null);
  protected readonly key = pageActionKey;
  protected readonly canClose = (): boolean => !this.busy();
  private completed: Exclude<PageAction, 'withdraw'> | null = null;
  private refreshPending = false;
  private readonly session = inject(AdminSession);
  private readonly text = inject(TranslocoService);
  private readonly toast = inject(ToastService);
  private readonly refusal = inject(RefusalNotice);
  private readonly paths = viewChild.required(PagePathConfirmation);
  private readonly destroy = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  public prepare(item: LifecyclePage, action: Exclude<PageAction, 'withdraw'>): void {
    if (this.busy() || !this.canDelete()) return;
    this.person.start();
    this.error.set('');
    this.collision.set(false);
    this.refused.set(false);
    this.retryAfter.set(null);
    this.pending.set({ item, action });
    this.usage.set(null);
    if (this.kind() === 'content' && action === 'trash') {
      void this.checkUsage(item);
      return;
    }
    this.confirming.set(action !== 'restore');
    if (action === 'restore') void this.run();
  }
  private async checkUsage(item: LifecyclePage): Promise<void> {
    this.busy.set(true);
    const account = this.session.me()?.id;
    const generation = this.session.generation();
    try {
      const usage = await firstValueFrom(
        this.injector
          .get(ContentAdministrationApi)
          .trashCheck(item.id, this.language?.locale() ?? 'en')
          .pipe(takeUntilDestroyed(this.destroy)),
      );
      if (
        account !== this.session.me()?.id ||
        generation !== this.session.generation() ||
        !this.canDelete()
      )
        return;
      this.usage.set(usage);
      this.confirming.set(true);
    } catch (error: unknown) {
      if (toApiError(error).status === 404) {
        this.refuse(this.text.translate('admin.selection.reason.missing'));
        return;
      }
      this.retryAfter.set(rateLimitWait(error));
      if (this.retryAfter() === null)
        this.error.set(this.text.translate('admin.selection.reason.checkFailed'));
    } finally {
      this.busy.set(false);
    }
  }
  protected finished(): void {
    // nobody goes on behind an open dialog
    this.person.start();
    if (this.refreshPending) {
      this.refreshPending = false;
      this.refreshRequested.emit();
    }
    if (this.completed) {
      const action = this.completed;
      this.completed = null;
      this.changed.emit(action);
    }
  }
  protected close(): void {
    if (!this.busy()) {
      this.confirming.set(false);
      this.pending.set(null);
    }
  }
  protected async run(): Promise<void> {
    const change = this.pending();
    if (!change || this.busy() || !this.canDelete()) return;
    this.error.set('');
    this.retryAfter.set(null);
    if (this.kind() === 'content' && change.action === 'trash' && !this.usage()) {
      await this.checkUsage(change.item);
      return;
    }
    const account = this.session.me()?.id;
    const generation = this.session.generation();
    this.busy.set(true);
    this.collision.set(false);
    try {
      const result = await confirmPagePaths(
        confirmed => {
          if (
            generation !== this.session.generation() ||
            account !== this.session.me()?.id ||
            !this.canDelete()
          )
            throw new DOMException('Page change canceled', 'AbortError');
          return firstValueFrom(
            (this.kind() === 'content'
              ? adminMutation(
                  this.injector.get(ContentAdministrationApi).change(change.item, change.action),
                  'outcome',
                )
              : adminMutation(
                  this.injector
                    .get(PageAdministrationApi)
                    .change(change.item, change.action, confirmed),
                  'outcome',
                )
            ).pipe(takeUntilDestroyed(this.destroy)),
          );
        },
        paths => this.paths().confirm(paths),
      );
      if (
        generation !== this.session.generation() ||
        account !== this.session.me()?.id ||
        !this.canDelete()
      )
        return;
      if (!result.changed) {
        this.refuse(
          this.text.translate(`admin.selection.reason.${pageActionReason(result.reason)}`),
        );
        return;
      }
      const dialogOpen = this.confirming();
      this.completed = dialogOpen ? change.action : null;
      this.confirming.set(false);
      this.pending.set(null);
      this.toast.show(
        this.text.translate(
          this.posts()
            ? 'admin.page.list.postActions.done.' + change.action
            : change.action === 'restore'
              ? this.kind() === 'content'
                ? 'admin.content.list.restored'
                : 'admin.page.list.restored'
              : `admin.blog.trash.${change.action === 'trash' ? 'moved' : 'purged'}`,
          { title: change.item.title, name: change.item.title },
        ),
        { kind: 'success' },
      );
      if (!dialogOpen) this.changed.emit(change.action);
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      const failure = toApiError(error);
      if (failure.code === 'password_confirmation_required') return;
      if (failure.status === 404) {
        this.refuse(this.text.translate('admin.selection.reason.missing'));
        return;
      }
      const collision = failure.editor?.collision;
      if (failure.status === 409) {
        this.refuse(
          collision
            ? this.text.translate('admin.page.list.restoreCollision', {
                title: change.item.title,
                path: collision.path,
                other: collision.title,
              })
            : this.text.translate('admin.selection.reason.conflict'),
        );
        return;
      }
      this.retryAfter.set(rateLimitWait(error));
      if (this.retryAfter() !== null) return;
      this.collision.set(collision !== undefined);
      const cause = this.refusal.take(error);
      this.error.set(
        collision
          ? this.text.translate('admin.page.list.restoreCollision', {
              title: change.item.title,
              path: collision.path,
              other: collision.title,
            })
          : this.text.translate(
              failure.code === 'state_conflict'
                ? 'admin.selection.reason.conflict'
                : (cause ?? 'admin.users.toast.failed'),
            ),
      );
      this.focusError(this.confirming());
    } finally {
      this.busy.set(false);
    }
  }
  private refuse(message: string): void {
    const dialogOpen = this.confirming();
    this.refused.set(true);
    this.error.set(message);
    this.refreshPending = dialogOpen;
    this.confirming.set(false);
    this.pending.set(null);
    if (!dialogOpen) this.refreshRequested.emit();
    this.focusError(dialogOpen);
  }
  private focusError(dialogOpen: boolean): void {
    if (dialogOpen) this.person.start();
    afterNextRender(
      () => {
        if (!this.person.goneOn())
          this.host.nativeElement.querySelector<HTMLElement>('[data-lifecycle-error]')?.focus();
      },
      { injector: this.injector },
    );
  }
}
