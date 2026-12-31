import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { ProjectModuleApi } from '@basic/api';
import {
  ActionBar,
  Button,
  EmptyState,
  ErrorState,
  FormFieldWrapper,
  Select,
  type SelectOption,
  Skeleton,
  Table,
  type TableColumn,
} from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

const MODULE = 'services';
const FIELDS = [
  'name',
  'area',
  'purpose',
  'status',
  'place',
  'address',
  'documentation',
  'nextStep',
] as const;
const ALL = '';

/** One row of the module's file `services.json`, as its endpoint publishes it. */
type Service = Readonly<Record<(typeof FIELDS)[number], string>>;

/**
 * The page of the module "Services": the accepted list pattern (filters in an action bar, a table that becomes cards
 * on a narrow screen, the loading, empty and error states) over the module's own endpoint.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ActionBar,
    Button,
    EmptyState,
    ErrorState,
    FormFieldWrapper,
    Select,
    Skeleton,
    Table,
    TranslocoPipe,
  ],
  selector: 'bx-project-services-page',
  styleUrl: './services-page.scss',
  templateUrl: './services-page.html',
})
export class ServicesPage {
  private readonly api = inject(ProjectModuleApi);
  private readonly texts = inject(TranslocoService);
  private readonly lang = toSignal(this.texts.langChanges$);

  protected readonly services = rxResource({
    stream: () => this.api.get<{ readonly items: readonly Service[] }>(MODULE),
  });
  protected readonly area = signal(ALL);
  protected readonly status = signal(ALL);
  protected readonly rows = computed(() =>
    this.all().filter(
      service =>
        [ALL, service.area].includes(this.area()) && [ALL, service.status].includes(this.status()),
    ),
  );
  /** The plural form the language asks for (`count.one`, `count.other`, in Polish also `few` and `many`). */
  protected readonly count = computed(() => {
    const count = this.rows().length;
    const form = new Intl.PluralRules(this.texts.getActiveLang()).select(count);

    return this.text(`count.${form}`, { count });
  });
  protected readonly areas = computed(() => this.options('area'));
  protected readonly statuses = computed(() => this.options('status'));
  protected readonly columns = computed((): TableColumn[] =>
    FIELDS.map(key => ({ key, label: this.text(`column.${key}`) })),
  );
  protected readonly problem = computed(() => ({
    title: this.text('unavailable.title'),
    detail: this.text('unavailable.text'),
  }));

  /** A resource that failed has no value to read; the page then shows its error state over an empty list. */
  private all(): readonly Service[] {
    return this.services.hasValue() ? this.services.value().items : [];
  }

  private options(field: 'area' | 'status'): SelectOption[] {
    const values = [...new Set(this.all().map(service => service[field]))].sort();

    return [
      { value: ALL, label: this.text('filter.all') },
      ...values.map(value => ({ value, label: value })),
    ];
  }

  private text(key: string, values: Record<string, unknown> = {}): string {
    this.lang();

    return this.texts.translate<string>(`project.services.${key}`, values);
  }
}
