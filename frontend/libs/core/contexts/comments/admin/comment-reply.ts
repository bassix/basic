import { ElementRef, inject, signal } from '@angular/core';
import { form, required, submit, validate } from '@angular/forms/signals';
import { ModuleState, toApiError } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type AdminComment, AdminCommentsApi, COMMENT_LIMITS } from '@basic/contexts/comments/api';
import { AdminNavBadges } from '@basic/features/admin-layout';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { adminMutation } from '../../../features/admin-layout/admin-save-recovery/admin-save-failure';

/** A late receipt never clears another comment's draft or another account's form. */
export class CommentReply {
  private readonly session = inject(AdminSession);
  private readonly modules = inject(ModuleState);
  private readonly api = inject(AdminCommentsApi);
  private readonly toast = inject(ToastService);
  private readonly badges = inject(AdminNavBadges);
  private readonly text = inject(TranslocoService);
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef);
  private epoch = 0;
  public readonly model = signal({ message: '', as: 'site' });
  public readonly fields = form(this.model, path => {
    required(path.message);
    validate(path.message, ({ value }) => {
      const length = Array.from(value().trim()).length;
      const { min, max } = COMMENT_LIMITS.message;
      return length >= min && length <= max ? undefined : { kind: 'length' };
    });
  });
  public readonly busy = signal(false);
  public readonly error = signal('');

  constructor(
    private readonly current: () => AdminComment | undefined,
    private readonly refresh: () => void,
  ) {}

  public reset(): void {
    this.epoch += 1;
    this.model.set({ message: '', as: 'site' });
    this.error.set('');
    this.busy.set(false);
  }

  public async publish(event: Event): Promise<void> {
    event.preventDefault();
    const row = this.current();
    const permitted = this.modules.active('comments') && this.session.can('comments.moderate');
    if (row === undefined || row.postGone || !permitted || this.busy()) return;
    const epoch = this.epoch;
    const generation = this.session.generation();
    const current = (): boolean =>
      epoch === this.epoch &&
      generation === this.session.generation() &&
      this.current()?.id === row.id &&
      this.session.can('comments.read');
    await submit(this.fields, async () => {
      this.busy.set(true);
      this.error.set('');
      try {
        await firstValueFrom(
          adminMutation(
            this.api.reply(row.id, {
              ...this.model(),
              status: row.status,
              approve: row.status === 'pending',
            }),
            'outcome',
          ),
        );
        if (!current()) return;
        this.model.set({ message: '', as: 'site' });
        this.toast.show(this.text.translate('admin.comments.replyPublished'));
        void this.badges.refresh(true);
        this.refresh();
      } catch (error: unknown) {
        if (!current()) return;
        const problem = toApiError(error);
        const unnamed = problem.violations.some(
          violation => violation.field === 'as' && violation.code === 'display_name_required',
        );
        this.error.set(
          unnamed ? 'ownNameMissing' : problem.status === 409 ? 'conflict' : 'replyFailed',
        );
        this.root.nativeElement.querySelector<HTMLElement>('.reply-error')?.focus();
      } finally {
        if (current()) this.busy.set(false);
      }
    });
  }
}
