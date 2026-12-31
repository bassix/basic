import { inject, Pipe, type PipeTransform } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';

import { type AdminListOutcome } from './admin-list-selection';

type ResultCounts = Readonly<Partial<Record<AdminListOutcome | 'ok', number>>>;

/** The word for the changed entries of a result. */
export type ChangedLabel =
  | 'changed'
  | 'queued'
  | 'done'
  | 'postsMoved'
  | 'postsRestored'
  | 'postsWithdrawn'
  | 'postsDeleted'
  | 'moved'
  | 'restored'
  | 'returned'
  | 'deleted'
  | 'published'
  | 'withdrawn'
  | 'deactivated'
  | 'reactivated'
  | 'approved'
  | 'unapproved'
  | 'spam'
  | 'notSpam'
  | 'unblocked';

const CHANGED: Readonly<Record<string, ChangedLabel | undefined>> = {
  move: 'moved',
  trash: 'moved',
  restore: 'returned',
  purge: 'deleted',
  delete: 'deleted',
  publish: 'published',
  withdraw: 'withdrawn',
  deactivate: 'deactivated',
  reactivate: 'reactivated',
  approve: 'approved',
  unapprove: 'unapproved',
  spam: 'spam',
  not_spam: 'notSpam',
  lift: 'unblocked',
};

/**
 * What an action did to its entries: "3 moved to the trash" instead of "3 changed". Contents and pages come back as
 * drafts and say `restored` themselves.
 */
export function changedLabelOf(action: string): ChangedLabel {
  return CHANGED[action] ?? 'changed';
}

/** Shared bulk feedback, including Media's `ok` count and Outbox's queued copies. */
@Pipe({ name: 'adminListResult', pure: false })
export class AdminListResultPipe implements PipeTransform {
  private readonly transloco = inject(TranslocoService);

  public transform(counts: ResultCounts, changedLabel: ChangedLabel = 'changed'): string {
    const changed = counts.changed ?? counts.ok ?? 0;
    const values = {
      changed,
      unchanged: counts.unchanged ?? 0,
      skipped: counts.skipped ?? 0,
      failed: counts.failed ?? 0,
      unknown: counts.unknown ?? 0,
    };
    const plural = new Intl.PluralRules(this.transloco.getActiveLang());
    const parts = (['changed', 'unchanged', 'skipped', 'failed', 'unknown'] as const)
      .filter(
        outcome => values[outcome] > 0 || (outcome === 'changed' && changedLabel === 'published'),
      )
      .map(outcome => {
        const count = values[outcome];
        const label = outcome === 'changed' ? changedLabel : outcome;
        return this.transloco.translate<string>(
          `admin.selection.counts.${label}.${plural.select(count)}`,
          { count },
        );
      });
    const key =
      parts.length === 0
        ? 'emptyResult'
        : changed > 0 || changedLabel === 'published'
          ? 'result'
          : 'nothingChanged';
    return this.transloco.translate<string>(`admin.selection.${key}`, { counts: parts.join(', ') });
  }
}
