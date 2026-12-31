import {
  ChangeDetectionStrategy,
  Component,
  forwardRef,
  inject,
  input,
  type Type,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import {
  type OperatorAdmin,
  OperatorAdminApi,
  OperatorApi,
  type OperatorPreview,
} from '@basic/api';
import { Alert, RichText, Skeleton } from '@basic/components';
import { type Locale } from '@basic/i18n';
import { DeveloperCredit, DeveloperImprint, OperatorBlock } from '@basic/templates';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { catchError, combineLatest, debounceTime, filter, map, of, switchMap } from 'rxjs';

import { adminMutation } from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';

/** Quiet time after the last keystroke before the draft is sent for a new preview. */
const SETTLE_MS = 400;

/**
 * The live preview of footer and legal notice (R-32-21): the unsaved draft goes to `POST /api/admin/legal/preview`,
 * which answers with the public projection only, and nothing is stored. The footer is the website's own
 * `bx-operator-block`, fed with that projection instead of `GET /api/operator`; contact placeholders of the legal
 * notice decode from it as well. Internal recipients and transport addresses are never part of the answer.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DeveloperCredit,
    DeveloperImprint,
    Alert,
    OperatorBlock,
    RichText,
    Skeleton,
    TranslocoPipe,
  ],
  providers: [
    {
      provide: OperatorApi,
      useFactory: (): Pick<OperatorApi, 'get'> => {
        const panel = inject<OperatorPreviewPanel>(
          forwardRef((): Type<OperatorPreviewPanel> => OperatorPreviewPanel),
        );

        return { get: () => panel.operator$ };
      },
    },
  ],
  selector: 'bx-operator-preview',
  styleUrl: './operator-preview.scss',
  templateUrl: './operator-preview.html',
})
export class OperatorPreviewPanel {
  /** The record as `PUT` would send it. */
  public readonly record = input.required<OperatorAdmin>();

  private readonly api = inject(OperatorAdminApi);
  private readonly transloco = inject(TranslocoService);

  /** The answer for the latest draft; `undefined` while loading, `null` when the preview failed. */
  protected readonly preview = toSignal(
    combineLatest([toObservable(this.record), this.transloco.langChanges$]).pipe(
      debounceTime(SETTLE_MS),
      switchMap(([record, locale]) =>
        adminMutation(this.api.preview(record, locale as Locale), 'outcome').pipe(
          catchError(() => of(null)),
        ),
      ),
    ),
  );

  public readonly operator$ = toObservable(this.preview).pipe(
    filter((preview): preview is OperatorPreview => preview !== undefined && preview !== null),
    map(preview => preview.operator),
  );
}
