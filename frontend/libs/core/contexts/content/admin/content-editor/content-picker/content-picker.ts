import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  model,
  output,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { type EditorContentSummary, EditorPagesApi } from '@basic/api';
import {
  Badge,
  BlockRegistry,
  Button,
  Chip,
  Dialog,
  EmptyState,
  ErrorState,
  FormFieldWrapper,
  Pagination,
  SearchField,
  Select,
  Skeleton,
} from '@basic/components';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import {
  blockSummary,
  contentState,
  pageSummary,
} from '../page-content-section/content-presentation';

/** Paged, read-only selection. Choosing a row only changes the owning editor's browser working copy. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Badge,
    Button,
    Chip,
    Dialog,
    EmptyState,
    ErrorState,
    FormFieldWrapper,
    Pagination,
    SearchField,
    Select,
    Skeleton,
    TranslocoPipe,
  ],
  selector: 'bx-content-picker',
  styleUrl: './content-picker.scss',
  templateUrl: './content-picker.html',
})
export class ContentPicker {
  public readonly open = model(false);
  public readonly mode = input<'existing' | 'copy'>('existing');
  public readonly locale = input<Locale>('en');
  public readonly selectedIds = input<readonly string[]>([]);
  public readonly chosen = output<EditorContentSummary>();

  private pending: EditorContentSummary | null = null;
  private readonly api = inject(EditorPagesApi);
  private readonly text = inject(TranslocoService);
  private readonly registry = inject(BlockRegistry);
  private readonly translations = toSignal(this.text.events$);
  private readonly uiLocale = toSignal(this.text.langChanges$, {
    initialValue: this.text.getActiveLang(),
  });
  protected readonly draft = linkedSignal(() => {
    this.open();
    return '';
  });
  protected readonly query = linkedSignal(() => {
    this.open();
    return { search: '', usage: '', page: 1 };
  });
  protected readonly results = rxResource({
    params: () => {
      const locale = this.uiLocale();
      return this.open()
        ? { ...this.query(), locale: locale && isLocale(locale) ? locale : DEFAULT_LOCALE }
        : undefined;
    },
    stream: ({ params }) =>
      this.api.contents(params.search, params.usage, params.page, params.locale),
  });
  protected readonly usageOptions = computed(() => {
    this.uiLocale();
    this.translations();
    return ['all', 'used', 'unused'].map(value => ({
      value: value === 'all' ? '' : value,
      label: this.text.translate<string>(`admin.content.usage.${value}`),
    }));
  });
  protected readonly failure = computed(() => {
    this.uiLocale();
    this.translations();
    return { title: this.text.translate<string>('admin.pages.area.failed') };
  });
  protected readonly count = computed(() => {
    this.uiLocale();
    this.translations();
    const count = this.results.hasValue() ? this.results.value().total : 0;
    return this.text.translate<string>(`admin.content.count.${count === 1 ? 'one' : 'other'}`, {
      count,
    });
  });

  constructor() {
    // A closed picker must release pending reads too; an idle resource alone leaves its current stream subscribed.
    effect(() => {
      if (!this.open()) this.results.set(undefined);
    });
  }

  protected search(value: string): void {
    this.query.update(query => ({ ...query, search: value.trim(), page: 1 }));
  }

  protected usage(value: string): void {
    if (!['', 'used', 'unused'].includes(value)) return;
    this.query.update(query => ({ ...query, usage: value, page: 1 }));
  }

  protected page(value: number): void {
    if (
      !Number.isSafeInteger(value) ||
      value < 1 ||
      !this.results.hasValue() ||
      value > this.results.value().pages
    )
      return;
    this.query.update(query => ({ ...query, page: value }));
  }

  protected hasChanges(row: EditorContentSummary): boolean {
    return row.languages.some(
      language =>
        language.locale === this.locale() &&
        language.state === 'published' &&
        language.unpublishedChanges,
    );
  }

  protected already(row: EditorContentSummary): boolean {
    return this.mode() === 'existing' && this.selectedIds().includes(row.id);
  }

  protected choose(row: EditorContentSummary): void {
    if (this.already(row) || row.trashed || this.results.isLoading() || !this.open()) return;
    this.pending = row;
    this.open.set(false);
  }

  protected closed(): void {
    const row = this.pending;
    this.pending = null;
    if (row !== null) this.chosen.emit(row);
  }

  protected state(row: EditorContentSummary): ReturnType<typeof contentState> {
    return contentState(row, this.locale());
  }

  protected summary(row: EditorContentSummary): string {
    return blockSummary(row.blockTypes, this.text, this.registry);
  }

  protected use(row: EditorContentSummary): string {
    return this.text.translate(
      `admin.content.usedOnPages.${row.usedOnCount === 1 ? 'one' : 'other'}`,
      { count: row.usedOnCount },
    );
  }

  protected pageNames(row: EditorContentSummary): string {
    return pageSummary(
      row.usedOn.map(page => page.title),
      row.usedOnCount,
      this.text,
    );
  }
}
