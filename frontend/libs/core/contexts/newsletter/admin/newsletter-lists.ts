import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { type ApiError, toApiError } from '@basic/api';
import {
  ActionBar,
  AdminSaveRecovery,
  Alert,
  Button,
  Checkbox,
  DateField,
  Dialog,
  EmptyState,
  ErrorState,
  FormFieldWrapper,
  IconButton,
  Input,
  Select,
  Table,
  type TableColumn,
  type TableEntryRow,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  type ListDraft,
  type NewsletterListRow,
  NewsletterListsApi,
  type NewsletterSegmentRow,
  type SegmentCriteria,
} from '@basic/contexts/newsletter/api';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import {
  formatNumber,
  formatTimestamp,
  isKnownLocale,
  LANGUAGE_NAMES,
  SUPPORTED_LOCALES,
} from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, map } from 'rxjs';

import { AdminHint } from '../../../features/admin-layout/admin-hint';
import {
  type AdminListResult,
  AdminListSelection,
} from '../../../features/admin-layout/admin-list-selection';
import {
  AdminSaveFailure,
  adminMutation,
} from '../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { listResource } from '../../../features/admin-layout/list-resource';
import { ListRows } from '../../../features/admin-layout/list-rows/list-rows';
import {
  type ListAction,
  ListToolbar,
  REMOVES,
} from '../../../features/admin-layout/list-toolbar/list-toolbar';

/** The message key (under `admin.lists.problem`) of a refused change: the server's rule, else a generic one. */
export function listProblemOf(error: ApiError): string {
  if (error.code === 'in_use') return 'inUse';
  if (error.code === 'name_conflict') return 'taken';
  return error.status === 422 ? 'invalid' : 'failed';
}

/** The list key a person types: lowercase letters, digits and hyphens, from a letter or digit, up to 40 characters. */
export const LIST_KEY = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Lists or segments one action takes. */
const BULK_LIMIT = 500;

/** The criteria of a segment as the form holds them: empty values are left out, as the API expects. */
export function criteriaOf(form: Record<keyof SegmentCriteria, string>): SegmentCriteria {
  return Object.fromEntries(
    Object.entries(form)
      .map(([key, value]) => [key, value.trim()])
      .filter(([, value]) => value !== ''),
  ) as SegmentCriteria;
}

type Editing =
  | { kind: 'list'; id: string | null }
  | { kind: 'segment'; id: string | null }
  | { kind: 'delete-list'; id: string }
  | { kind: 'delete-segment'; id: string };

/**
 * The Lists tab (R-30-20, R-30-21): lists named per language, public or private, with how many people are on
 * them and how many a campaign can reach, and the saved segments (list, language, source, signed-up-between).
 * The page is for administrators; changing needs `newsletter.subscribers.write`, and the server answers 403 to
 * everybody else.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminPageActions,
    AdminSaveRecovery,
    ActionBar,
    AdminHint,
    ListRows,
    ListToolbar,
    Alert,
    Button,
    Checkbox,
    DateField,
    Dialog,
    EmptyState,
    ErrorState,
    FormFieldWrapper,
    IconButton,
    Input,
    Select,
    Table,
    TranslocoPipe,
  ],
  selector: 'bx-admin-newsletter-lists',
  styleUrl: './newsletter-lists.scss',
  templateUrl: './newsletter-lists.html',
})
export class AdminNewsletterLists {
  protected readonly saveFailure = new AdminSaveFailure();
  public readonly section = input<'lists' | 'segments'>('lists');
  private readonly toolbar = viewChild(ListToolbar);
  private readonly fromDate = viewChild<DateField>('fromDate');
  private readonly toDate = viewChild<DateField>('toDate');
  protected readonly datesValid = computed(
    () => (this.fromDate()?.valid() ?? true) && (this.toDate()?.valid() ?? true),
  );
  private readonly api = inject(NewsletterListsApi);
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$, {
    initialValue: this.transloco.getActiveLang(),
  });
  private readonly toast = inject(ToastService);
  protected readonly locale = computed(() => {
    const lang = this.lang();
    return isKnownLocale(lang) ? lang : 'en';
  });
  protected readonly session = inject(AdminSession);
  protected readonly locales = SUPPORTED_LOCALES;
  protected readonly names = LANGUAGE_NAMES;
  private readonly bulkAuthorization = computed(
    () => ({
      account: this.session.me()?.id,
      generation: this.session.generation?.(),
      read: this.session.can('newsletter.subscribers.read'),
      write: this.session.can('newsletter.subscribers.write'),
    }),
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
  private readonly bulkContext = computed(() => ({
    section: this.section(),
    authorization: this.bulkAuthorization(),
  }));
  protected readonly overview = listResource(
    {
      params: () => this.bulkAuthorization(),
      stream: ({ params }) =>
        this.api.overview().pipe(map(data => ({ ...data, authorization: params }))),
    },
    { entries: answer => answer.lists.length + answer.segments.length },
  );
  protected readonly selection = new AdminListSelection(
    () =>
      this.overview.current()?.authorization === this.bulkAuthorization() &&
      this.session.can('newsletter.subscribers.write')
        ? {
            context: JSON.stringify(this.bulkContext()),
            rows: this.rows().map(row => ({
              id: row.id,
              label: row.name,
            })),
          }
        : undefined,
    () => this.bulkContext(),
    () => this.bulkAuthorization(),
  );
  protected selectRows(ids: readonly string[]): void {
    if (this.selection.busy()) return;
    this.selection.select(ids.slice(0, BULK_LIMIT));
    this.limited.set(ids.length > BULK_LIMIT);
  }
  private readonly limited = linkedSignal(() => {
    this.selection.selectedIds();
    return false;
  });
  /** "500 selected" alone does not say why the rest is not. */
  protected readonly selectionStatus = computed(() =>
    this.limited()
      ? this.text('admin.selection.selected.other', { count: BULK_LIMIT }) +
        '. ' +
        this.text('admin.selection.limit', { count: BULK_LIMIT })
      : undefined,
  );
  protected readonly bulkResult = linkedSignal<AdminListResult | null>(() => {
    this.bulkContext();
    return null;
  });
  private readonly bulkFocus = afterRenderEffect(() => {
    if (this.bulkResult() && !this.selection.busy()) this.toolbar()?.returnToSelection();
  });
  protected countKey(count: number): string {
    return 'admin.selection.confirmation.' + new Intl.PluralRules(this.locale()).select(count);
  }
  protected focusSelection(): void {
    this.toolbar()?.focusSelection();
  }
  protected readonly bulkActions = computed((): readonly ListAction[] =>
    this.session.can('newsletter.subscribers.write')
      ? [{ id: 'delete', label: this.text(this.area() + 'deleteConfirm'), ...REMOVES }]
      : [],
  );
  protected prepareBulk(): void {
    if (this.busy()) return;
    this.editing.set(null);
    this.selection.prepare(() => true);
  }
  protected async deleteSelected(): Promise<void> {
    const consent = this.selection.pending();
    if (!consent || this.busy()) return;
    this.focusSelection();
    const context = this.bulkContext();
    const section = this.section();
    let stopped = false;
    const result = await this.selection.execute(
      consent,
      () => this.session.can('newsletter.subscribers.write'),
      async row => {
        if (stopped) return { outcome: 'skipped', reason: 'unattempted' };
        try {
          await firstValueFrom(
            section === 'lists'
              ? adminMutation(this.api.deleteList(row.id, { handleForbidden: true }), 'outcome')
              : adminMutation(this.api.deleteSegment(row.id, { handleForbidden: true }), 'outcome'),
          );
          return 'changed';
        } catch (error) {
          const failure = toApiError(error);
          if (failure.status === 401 || failure.status === 403) stopped = true;
          if ([401, 403, 404, 409, 422].includes(failure.status))
            return {
              outcome: 'skipped',
              reason:
                failure.status === 403
                  ? 'forbidden'
                  : failure.code === 'in_use'
                    ? 'inUse'
                    : 'skipped',
            };
          return failure.status >= 400 && failure.status < 500 ? 'failed' : 'unknown';
        }
      },
    );
    if (result) {
      this.bulkResult.set({
        ...result,
        rows: result.rows.map(row =>
          row.reason === 'inUse'
            ? { ...row, detail: `${row.label}: ${this.text('admin.lists.problem.inUse')}` }
            : row,
        ),
      });
      if (!stopped && context === this.bulkContext()) this.overview.reload();
    }
  }
  protected readonly editing = signal<Editing | null>(null);
  protected readonly open = computed(() => this.editing() !== null);
  protected readonly busy = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly field = signal('');
  protected readonly area = computed(() => 'admin.' + this.section() + '.');
  protected readonly deleting = computed(() => this.editing()?.kind.startsWith('delete-') ?? false);
  protected readonly objectName = computed(() => {
    const data = this.overview.hasValue() ? this.overview.value() : undefined;
    const mode = this.editing();
    return mode?.kind === 'delete-list'
      ? this.nameOf(data?.lists.find(row => row.id === mode.id))
      : (data?.segments.find(row => row.id === mode?.id)?.name ?? '');
  });
  protected readonly columns = computed<TableColumn[]>(() => [
    { key: 'name', label: this.text('admin.lists.name'), detailKey: 'key' },
    ...(this.section() === 'lists'
      ? [
          { key: 'visibility', label: this.text('admin.lists.visibility') },
          {
            key: 'members',
            label: this.text('admin.lists.members'),
            type: 'number' as const,
          },
        ]
      : [
          {
            key: 'filter',
            label: this.text('admin.segments.criteria'),
            wide: true,
          },
        ]),
    {
      key: 'confirmed',
      label: this.text('admin.lists.reachable'),
      type: 'number',
    },
    ...(this.session.can('newsletter.subscribers.write')
      ? [{ key: 'actions', label: this.text('admin.lists.actions') }]
      : []),
  ]);
  protected readonly rows = computed(() => {
    if (!this.overview.hasValue()) return [];
    const data = this.overview.value();
    return this.section() === 'lists'
      ? data.lists.map(
          row =>
            ({
              id: row.id,
              selectionId: row.id,
              key: row.key,
              members: row.members,
              confirmed: row.confirmed,
              name: this.nameOf(row),
              visibility: this.text('admin.lists.' + (row.public ? 'public' : 'private')),
            }) satisfies TableEntryRow,
        )
      : data.segments.map(
          row =>
            ({
              id: row.id,
              selectionId: row.id,
              name: row.name,
              confirmed: row.confirmed,
              filter: this.summary(row),
            }) satisfies TableEntryRow,
        );
  });
  protected readonly listOptions = computed(() => [
    { value: '', label: this.text('admin.newsletter.allLists') },
    ...(this.overview.hasValue() ? this.overview.value().lists : []).map(row => ({
      value: row.id,
      label: this.nameOf(row),
    })),
  ]);
  protected readonly languageOptions = computed(() => [
    { value: '', label: this.text('admin.newsletter.allLanguages') },
    ...this.locales.map(value => ({ value, label: this.names[value] })),
  ]);
  protected readonly sourceOptions = computed(() =>
    ['', 'form', 'import'].map(value => ({
      value,
      label: this.text(
        'admin.segments.' +
          (value === 'form' ? 'sourceForm' : value === 'import' ? 'sourceImport' : 'allSources'),
      ),
    })),
  );

  protected text(key: string, params: Readonly<Record<string, unknown>> = {}): string {
    this.lang();
    return this.transloco.translate(key, params);
  }
  protected count(): string {
    return formatNumber(this.rows().length, this.locale());
  }
  protected edit(id: string): void {
    if (!this.overview.hasValue()) return;
    const data = this.overview.value();
    const list = data.lists.find(row => row.id === id);
    const segment = data.segments.find(row => row.id === id);
    if (this.section() === 'lists' && list) this.editList(list);
    else if (segment) this.editSegment(segment);
  }
  protected readonly draft = signal<ListDraft>({
    key: '',
    names: {},
    public: false,
  });
  protected readonly segment = signal<{
    name: string;
    criteria: Record<keyof SegmentCriteria, string>;
  }>({
    name: '',
    criteria: { list: '', locale: '', source: '', from: '', to: '' },
  });

  protected nameOf(list: NewsletterListRow | undefined): string {
    return list?.names[this.locale()] ?? Object.values(list?.names ?? {})[0] ?? list?.key ?? '';
  }

  protected listName(id: string | undefined): string {
    const found = (this.overview.hasValue() ? this.overview.value().lists : []).find(
      list => list.id === id,
    );
    return found ? this.nameOf(found) : (id ?? '');
  }

  protected summary(row: NewsletterSegmentRow): string {
    return (
      Object.entries(row.criteria)
        .map(([key, value]) => {
          const label = this.text('admin.segments.' + key);
          const display =
            key === 'list'
              ? this.listName(String(value))
              : key === 'locale' && isKnownLocale(value)
                ? LANGUAGE_NAMES[value]
                : key === 'source'
                  ? this.text(
                      'admin.segments.' + (value === 'form' ? 'sourceForm' : 'sourceImport'),
                    )
                  : formatTimestamp(value + 'T12:00:00Z', this.locale(), 'date', 'UTC');
          return label + ': ' + display;
        })
        .join(' · ') || this.text('admin.segments.everyone')
    );
  }

  protected newList(): void {
    this.draft.set({ key: '', names: {}, public: false });
    this.begin({ kind: 'list', id: null });
  }

  protected editList(list: NewsletterListRow): void {
    this.draft.set({ key: list.key, names: list.names, public: list.public });
    this.begin({ kind: 'list', id: list.id });
  }

  protected newSegment(): void {
    this.clearDates();
    this.segment.set({
      name: '',
      criteria: { list: '', locale: '', source: '', from: '', to: '' },
    });
    this.begin({ kind: 'segment', id: null });
  }

  protected editSegment(row: NewsletterSegmentRow): void {
    this.clearDates();
    this.segment.set({
      name: row.name,
      criteria: {
        list: '',
        locale: '',
        source: '',
        from: '',
        to: '',
        ...row.criteria,
      },
    });
    this.begin({ kind: 'segment', id: row.id });
  }

  protected ask(kind: 'delete-list' | 'delete-segment', id: string): void {
    this.begin({ kind, id });
  }

  protected close(): void {
    if (this.busy()) return;
    this.clearDates();
    this.editing.set(null);
  }

  private clearDates(): void {
    this.fromDate()?.clear();
    this.toDate()?.clear();
  }

  protected setKey(value: string): void {
    this.draft.update(d => ({
      ...d,
      key: value.trim().toLowerCase(),
    }));
  }

  protected setName(locale: string, value: string): void {
    this.draft.update(d => {
      const { [locale]: _gone, ...rest } = d.names;
      return {
        ...d,
        names: value.trim() ? { ...rest, [locale]: value } : rest,
      };
    });
  }

  protected setPublic(value: boolean): void {
    this.draft.update(d => ({ ...d, public: value }));
  }

  protected setSegmentName(value: string): void {
    this.segment.update(s => ({ ...s, name: value }));
  }

  protected setCriterion(key: keyof SegmentCriteria, value: string): void {
    this.segment.update(s => ({
      ...s,
      criteria: { ...s.criteria, [key]: value },
    }));
  }

  protected readonly listValid = computed(
    () => LIST_KEY.test(this.draft().key) && Object.keys(this.draft().names).length > 0,
  );

  protected async saveList(): Promise<void> {
    const mode = this.editing();
    if (mode?.kind !== 'list' || !this.start()) return;
    if (!this.listValid()) {
      this.field.set(LIST_KEY.test(this.draft().key) ? 'name' : 'key');
      this.problem.set('invalid');
      return;
    }
    await this.run(
      () =>
        firstValueFrom(
          adminMutation(this.api.saveList(mode.id, this.draft()), {
            failure: this.saveFailure,
            retry: () => this.saveList(),
          }),
        ),
      () => this.saveList(),
    );
  }

  protected async saveSegment(): Promise<void> {
    const mode = this.editing();
    if (mode?.kind !== 'segment' || !this.start() || !this.datesValid()) return;
    if (!this.segment().name.trim()) {
      this.field.set('name');
      this.problem.set('invalid');
      return;
    }
    const { name, criteria } = this.segment();
    await this.run(
      () =>
        firstValueFrom(
          adminMutation(
            this.api.saveSegment(mode.id, {
              name: name.trim(),
              criteria: criteriaOf(criteria),
            }),
            { failure: this.saveFailure, retry: () => this.saveSegment() },
          ),
        ),
      () => this.saveSegment(),
    );
  }

  protected async remove(): Promise<void> {
    const mode = this.editing();
    if (mode?.kind !== 'delete-list' && mode?.kind !== 'delete-segment') return;
    await this.run(() =>
      firstValueFrom(
        mode.kind === 'delete-list'
          ? adminMutation(this.api.deleteList(mode.id), {
              failure: this.saveFailure,
              retry: () => this.remove(),
            })
          : adminMutation(this.api.deleteSegment(mode.id), {
              failure: this.saveFailure,
              retry: () => this.remove(),
            }),
      ),
    );
  }

  private begin(mode: Editing): void {
    this.saveFailure.clear();
    if (!this.session.can('newsletter.subscribers.write') || this.selection.busy()) return;
    this.selection.cancel();
    this.problem.set(null);
    this.field.set('');
    this.editing.set(mode);
  }

  /** Whether a change may start; then nothing the attempt before said stays. */
  private start(): boolean {
    if (this.busy() || this.selection.busy() || !this.session.can('newsletter.subscribers.write'))
      return false;
    this.saveFailure.clear();
    this.problem.set(null);
    this.field.set('');
    return true;
  }

  private async run(work: () => Promise<unknown>, retrySave?: () => Promise<void>): Promise<void> {
    if (!this.start()) return;
    this.busy.set(true);
    try {
      await work();
      this.toast.show(this.text(this.area() + (this.deleting() ? 'deleted' : 'saved')), {
        kind: 'success',
      });
      this.clearDates();
      this.editing.set(null);
      this.overview.reload();
    } catch (error: unknown) {
      if (this.saveFailure.told()) return;
      if (retrySave && this.saveFailure.capture(error, retrySave)) return;
      const failure = toApiError(error);
      const field = failure.violations[0]?.field ?? '';
      this.field.set(
        this.deleting()
          ? ''
          : failure.code === 'name_conflict'
            ? this.editing()?.kind === 'list'
              ? 'key'
              : 'name'
            : field.startsWith('names')
              ? 'name'
              : (['key', 'name', 'from', 'to'].find(
                  key => field === key || field === 'criteria.' + key,
                ) ?? ''),
      );
      this.problem.set(listProblemOf(failure));
    } finally {
      this.busy.set(false);
    }
  }
}
