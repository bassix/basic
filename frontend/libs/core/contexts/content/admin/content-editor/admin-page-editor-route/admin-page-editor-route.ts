import { ChangeDetectionStrategy, Component, inject, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { type LeaveConfirmation } from '@basic/features/admin-layout/leave-guard';

import { AdminPageEditor } from '../admin-page-editor/admin-page-editor';

/** The router reuses this route. Scope forms, recovery actions and pending reads to one page id. */
@Component({
  selector: 'bx-admin-page-editor-route',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminPageEditor],
  templateUrl: './admin-page-editor-route.html',
  styleUrl: './admin-page-editor-route.scss',
})
export class AdminPageEditorRoute implements LeaveConfirmation {
  protected readonly params = toSignal(inject(ActivatedRoute).paramMap, { requireSync: true });
  private readonly editor = viewChild.required(AdminPageEditor);

  public canLeave(): boolean | Promise<boolean> {
    return this.editor().canLeave();
  }
}
