import { inject } from '@angular/core';
import { ToastService } from '@basic/components';
import { TranslocoService } from '@jsverse/transloco';

import { AdminListResultPipe, type ChangedLabel } from './admin-list-result.pipe';
import { type AdminListResult } from './admin-list-selection';

/**
 * For a list action whose place is gone when it ends, so that its report cannot be shown there: the numbers and every
 * entry that was not changed, as a message where the person is now. Call in an injection context.
 */
export function listResultToast(): (result: AdminListResult, changed: ChangedLabel) => void {
  const toasts = inject(ToastService);
  const text = inject(TranslocoService);
  const counts = new AdminListResultPipe();
  return (result, changed) => {
    const refused = result.rows.filter(row => row.outcome !== 'changed');
    const lines = refused.map(
      row =>
        row.detail ??
        (row.reason
          ? row.label + ': ' + text.translate<string>('admin.selection.reason.' + row.reason)
          : row.label),
    );
    toasts.show([counts.transform(result.counts, changed), ...lines].join(' '), {
      kind: result.counts.failed + result.counts.unknown > 0 ? 'error' : 'success',
    });
  };
}
