import { computed, linkedSignal, signal } from '@angular/core';

export interface AdminSelectionRow {
  readonly id: string;
  readonly label: string;
}

export interface AdminSelectionPage {
  /** Account, list and query generation. Supply no page while loading, stale or failed. */
  readonly context: string;
  readonly rows: readonly AdminSelectionRow[];
}

export type AdminListOutcome = 'changed' | 'unchanged' | 'skipped' | 'failed' | 'unknown';

export interface AdminListConsent {
  readonly rows: readonly AdminSelectionRow[];
  readonly skipped: number;
  readonly skippedRows: readonly AdminSelectionRow[];
}

export interface AdminListResult {
  /** What was done, when the list says it better than "3 changed": "3 requests marked as done." */
  readonly message?: string;
  readonly counts: Readonly<Record<AdminListOutcome, number>>;
  readonly rows: readonly (AdminSelectionRow & {
    readonly outcome: AdminListOutcome;
    readonly reason?: string;
    /** The whole line about this entry, in place of its label and reason. */
    readonly detail?: string;
  })[];
}

/** Page-only selection and serial execution; features own permissions, action rules and API adapters. */
export class AdminListSelection {
  private readonly scope;
  private readonly context;
  private readonly authorization;
  private readonly ids;
  private readonly consent;
  private readonly feedback;
  public readonly selectedIds;
  public readonly pending;
  public readonly result;
  private readonly running = signal(false);
  public readonly busy = this.running.asReadonly();

  constructor(
    page: () => AdminSelectionPage | undefined,
    context: () => unknown = () => page()?.context,
    authorization: () => unknown = context,
  ) {
    this.scope = computed(() => ({ page: page() }));
    const listed = computed(() => page() !== undefined);
    // Keep query generation available while its response is loading or being replaced.
    const key = computed(context);
    this.context = computed(() => ({ key: key() }));
    // Unlike navigation, an account/session or permission change must discard protected labels.
    const access = computed(authorization);
    this.authorization = computed(() => ({ key: access() }));
    this.ids = linkedSignal<{ page: AdminSelectionPage | undefined }, readonly string[]>({
      source: this.scope,
      computation: (scope, previous) =>
        scope.page === undefined || previous?.source.page?.context !== scope.page.context
          ? []
          : this.visible(previous?.value ?? [], scope.page.rows),
    });
    // The consent names its entries itself, so a new answer to the same query leaves the question open. It ends with
    // the query, the account or the list.
    this.consent = linkedSignal<AdminListConsent | null>(() => {
      this.context();
      this.authorization();
      listed();
      return null;
    });
    this.feedback = linkedSignal<AdminListResult | null>(() => {
      this.context();
      this.authorization();
      return null;
    });
    this.selectedIds = this.ids.asReadonly();
    this.pending = this.consent.asReadonly();
    this.result = this.feedback.asReadonly();
  }

  public select(ids: readonly string[]): void {
    if (this.busy()) return;
    this.ids.set(this.visible(ids, this.scope().page?.rows ?? []));
    this.consent.set(null);
    this.feedback.set(null);
  }

  public clear(): void {
    this.select([]);
  }

  public cancel(): void {
    this.consent.set(null);
  }

  public prepare(eligible: (row: AdminSelectionRow) => boolean): AdminListConsent | null {
    if (this.busy()) return null;
    const selected = new Set(this.selectedIds());
    const rows = (this.scope().page?.rows ?? []).filter(row => selected.has(row.id));
    const accepted = rows.filter(eligible);
    const snapshot = (items: readonly AdminSelectionRow[]): readonly AdminSelectionRow[] =>
      Object.freeze(items.map(row => Object.freeze({ id: row.id, label: row.label })));
    const consent = rows.length
      ? Object.freeze({
          rows: snapshot(accepted),
          skippedRows: snapshot(rows.filter(row => !accepted.includes(row))),
          skipped: rows.length - accepted.length,
        })
      : null;
    this.consent.set(consent);
    return consent;
  }

  /** Focus the page control before calling: execution clears the selection and makes actions inert. */
  public async execute(
    consent: AdminListConsent,
    eligible: (row: AdminSelectionRow) => boolean,
    apply: (
      row: AdminSelectionRow,
      current: () => boolean,
    ) => Promise<
      AdminListOutcome | { readonly outcome: AdminListOutcome; readonly reason?: string }
    >,
  ): Promise<AdminListResult | undefined> {
    if (this.busy() || this.pending() !== consent || this.scope().page === undefined)
      return undefined;
    const context = this.context();
    const authorization = this.authorization();
    const authorized = (): boolean => this.authorization() === authorization;
    const current = (): boolean => this.context() === context && authorized();
    const counts: Record<AdminListOutcome, number> = {
      changed: 0,
      unchanged: 0,
      skipped: consent.skipped,
      failed: 0,
      unknown: 0,
    };
    const rows: AdminListResult['rows'][number][] = consent.skippedRows.map(row =>
      Object.freeze({ ...row, outcome: 'skipped' as const }),
    );
    this.running.set(true);
    this.consent.set(null);
    this.ids.set([]);
    this.feedback.set(null);
    try {
      for (const row of consent.rows) {
        let result:
          | AdminListOutcome
          | { readonly outcome: AdminListOutcome; readonly reason?: string } = 'skipped';
        try {
          // Adapters must also call current() and recheck permissions after asynchronous reads.
          if (current() && eligible(row)) result = await apply(row, current);
        } catch {
          // A rejected request may have committed on the server. Never retry it automatically.
          result = 'unknown';
        }
        const detail = typeof result === 'string' ? { outcome: result } : result;
        counts[detail.outcome] += 1;
        rows.push(Object.freeze({ ...row, ...detail }));
      }
      if (!authorized()) return undefined;
      const result = Object.freeze({
        counts: Object.freeze(counts),
        rows: Object.freeze(rows),
      });
      this.feedback.set(result);
      return result;
    } finally {
      this.running.set(false);
    }
  }

  private visible(ids: readonly string[], rows: readonly AdminSelectionRow[]): readonly string[] {
    const visible = new Set(rows.map(row => row.id));
    return [...new Set(ids)].filter(id => visible.has(id) && id !== '');
  }
}
