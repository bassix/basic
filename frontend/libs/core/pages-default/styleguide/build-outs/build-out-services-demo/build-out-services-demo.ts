import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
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
import { provideTranslocoScope, TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { ADMIN } from '../../../../features/admin-language/admin-translation-loader';
import {
  type ActiveFilter,
  ActiveFilters,
} from '../../../../features/admin-layout/list-toolbar/active-filters/active-filters';
import { choiceChip } from '../../../../features/admin-layout/list-toolbar/active-filters/filter-chips';
import { ListFilters } from '../../../../features/admin-layout/list-toolbar/list-filters/list-filters';
import { STYLEGUIDE_SCOPE } from '../../styleguide-texts';

import { ServicesFixture } from './services-fixture';
/** Contained example: data and changes belong only to this preview. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    ActionBar,
    ActiveFilters,
    Button,
    EmptyState,
    ErrorState,
    FormFieldWrapper,
    ListFilters,
    Select,
    Skeleton,
    Table,
  ],
  providers: [
    ServicesFixture,
    provideTranslocoScope(STYLEGUIDE_SCOPE, { scope: 'admin', loader: ADMIN }),
  ],
  selector: 'bx-build-out-services-demo',
  templateUrl: './build-out-services-demo.html',
  styleUrl: './build-out-services-demo.scss',
})
export class BuildOutServicesDemo {
  private readonly fixture = inject(ServicesFixture);
  private readonly texts = inject(TranslocoService);
  // A language event precedes its lazy catalogue; derived values must follow the loaded scope.
  private readonly loaded = toSignal(
    this.texts.selectTranslate<string>('buildOuts.services.column.name', {}, STYLEGUIDE_SCOPE),
    // Equal labels (for example English and French "Service") still mark a newly loaded language.
    { equal: () => false },
  );
  protected readonly services = rxResource({
    stream: () => this.fixture.load(),
  });
  protected readonly area = signal('');
  protected readonly status = signal('');
  private readonly fields = [
    'name',
    'area',
    'purpose',
    'status',
    'place',
    'address',
    'documentation',
    'nextStep',
  ] as const;
  protected readonly all = computed(() =>
    (this.services.hasValue() ? this.services.value() : []).map(service => ({
      ...service,
      cells: Object.fromEntries(
        this.fields.map(field => [field, this.text('rows.' + service.id + '.' + field)]),
      ),
    })),
  );
  protected readonly rows = computed(() =>
    this.all()
      .filter(
        row =>
          (!this.area() || row.area === this.area()) &&
          (!this.status() || row.status === this.status()),
      )
      .map(row => row.cells),
  );
  protected readonly columns = computed((): TableColumn[] =>
    this.fields.map(key => ({ key, label: this.text('column.' + key) })),
  );
  protected readonly areas = computed(() => this.options('area'));
  protected readonly statuses = computed(() => this.options('status'));
  protected readonly activeFilters = computed<readonly ActiveFilter[]>(() => [
    ...choiceChip('area', this.text('filter.area'), this.areas(), this.area()),
    ...choiceChip('status', this.text('filter.status'), this.statuses(), this.status()),
  ]);
  protected clear(key: string): void {
    if (key !== 'status') this.area.set('');
    if (key !== 'area') this.status.set('');
  }
  protected readonly problem = computed(() => ({
    title: this.text('unavailable.title'),
    detail: this.text('unavailable.text'),
  }));
  protected readonly count = computed(() => {
    const count = this.rows().length;
    const form = new Intl.PluralRules(this.texts.getActiveLang()).select(count);
    return this.text('count.' + form, { count });
  });
  private options(field: 'area' | 'status'): SelectOption[] {
    return [
      { value: '', label: this.text('filter.all') },
      ...[...new Map(this.all().map(row => [row[field], row.cells[field] ?? '']))].map(
        ([value, label]) => ({
          value,
          label,
        }),
      ),
    ];
  }
  private text(key: string, values: Record<string, unknown> = {}): string {
    if (this.loaded() === undefined) return '';
    return this.texts.translate<string>('styleguide.buildOuts.services.' + key, values);
  }
}
