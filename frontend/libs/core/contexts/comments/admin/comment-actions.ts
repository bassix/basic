import { inject, signal } from '@angular/core';
import { ModuleState } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  type AdminComment,
  AdminCommentsApi,
  type CommentAction,
} from '@basic/contexts/comments/api';
import { AdminListSelection, AdminNavBadges, PersonWatch } from '@basic/features/admin-layout';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { adminMutation } from '../../../features/admin-layout/admin-save-recovery/admin-save-failure';

import { commentActions } from './comment-data';

/** The shared page selection owns consent and results, including changes of account and query. */
export class CommentActions {
  private readonly api = inject(AdminCommentsApi);
  private readonly session = inject(AdminSession);
  private readonly modules = inject(ModuleState);
  private readonly badges = inject(AdminNavBadges);
  private readonly toast = inject(ToastService);
  private readonly text = inject(TranslocoService);
  public readonly selection: AdminListSelection;
  public readonly action = signal<CommentAction>('approve');
  public readonly focusTarget = signal<string | null>(null);
  /** Whether the person has gone on since the action, so that `focusTarget` is given up. */
  public readonly person = new PersonWatch(() => this.context());
  private nextRow = '';
  /** What was ticked before an action of one row took over the selection. */
  private ticked: readonly string[] = [];
  private snapshot = new Map<string, AdminComment>();

  constructor(
    private readonly rows: () => readonly AdminComment[] | undefined,
    private readonly context: () => string,
    private readonly refresh: () => void,
    /** In the list the toolbar tells the result. */
    private readonly listed: () => boolean = () => false,
  ) {
    this.selection = new AdminListSelection(
      () => {
        const rows = this.rows();
        return rows === undefined || !this.session.can('comments.read')
          ? undefined
          : {
              context: context(),
              rows: rows.map(row => ({ id: row.id, label: row.name })),
            };
      },
      context,
      () => [
        this.session.me(),
        this.session.generation(),
        this.session.permissions(),
        this.modules.active('comments'),
      ],
    );
  }

  public allowed(row: AdminComment): readonly CommentAction[] {
    return commentActions(
      row,
      this.modules.active('comments') && this.session.can('comments.moderate'),
      this.session.can('comments.delete'),
    );
  }

  public prepare(action: CommentAction, row?: AdminComment): void {
    if (this.selection.busy()) return;
    this.ticked = this.selection.selectedIds();
    if (row !== undefined) this.selection.select([row.id]);
    this.action.set(action);
    const rows = this.rows() ?? [];
    const index = row === undefined ? -1 : rows.findIndex(item => item.id === row.id);
    this.nextRow = row === undefined ? 'result' : (rows[index + 1]?.id ?? 'count');
    this.snapshot = new Map((this.rows() ?? []).map(item => [item.id, item]));
    const pending = this.selection.prepare(item => {
      const current = this.snapshot.get(item.id);
      return current !== undefined && this.allowed(current).includes(action);
    });
    const lifecycle = ['trash', 'restore', 'delete'].includes(action);
    if (pending !== null && row !== undefined && !lifecycle) void this.execute();
  }

  /** Nothing happens, and the list looks as before: an action of one row leaves no selection behind. */
  public cancel(): void {
    this.selection.cancel();
    this.selection.select(this.ticked);
  }

  public async execute(): Promise<void> {
    const consent = this.selection.pending();
    if (consent === null) return;
    this.person.start();
    const action = this.action();
    const result = await this.selection.execute(
      consent,
      row => {
        const item = this.snapshot.get(row.id);
        return item !== undefined && this.allowed(item).includes(action);
      },
      async (row, current) => {
        const item = this.snapshot.get(row.id);
        if (!current() || item === undefined || !this.allowed(item).includes(action))
          return 'skipped';
        const response = await firstValueFrom(
          adminMutation(this.api.bulk(action, [{ id: item.id, status: item.status }]), 'outcome'),
        );
        const result = response.items[0];
        return {
          outcome: result?.changed === true ? 'changed' : 'failed',
          reason:
            result?.reason === 'state_conflict'
              ? 'conflict'
              : result?.reason === 'post_gone'
                ? 'missing'
                : (result?.reason ?? 'unknown'),
        };
      },
    );
    if (result === undefined) return;
    if (result.counts.changed > 0) {
      if (!this.listed()) this.toast.show(this.text.translate('admin.comments.saved'));
      void this.badges.refresh(true);
    }
    this.refresh();
    this.focusTarget.set(this.nextRow);
  }
}
