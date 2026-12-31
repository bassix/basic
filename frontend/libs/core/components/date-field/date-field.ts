import { OverlayContainer } from '@angular/cdk/overlay';
import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  computed,
  effect,
  inject,
  input,
  model,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DateAdapter, MAT_DATE_FORMATS } from '@angular/material/core';
import {
  MatDatepicker,
  MatDatepickerInput,
  MatDatepickerIntl,
  MatDatepickerToggle,
} from '@angular/material/datepicker';
import { INTL_LOCALES } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { injectFieldBinding } from '../form-field/field-binding';
import { injectLocale } from '../format/locale';

import { DATE_FIELD_FORMATS, LocaleDateAdapter } from './date-adapter';
import { DateOverlayContainer } from './date-overlay';

/** A localized date editor whose public value is YYYY-MM-DD, without a time zone. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDatepicker, MatDatepickerInput, MatDatepickerToggle, TranslocoPipe],
  providers: [
    { provide: OverlayContainer, useClass: DateOverlayContainer },
    { provide: DateAdapter, useClass: LocaleDateAdapter },
    { provide: MAT_DATE_FORMATS, useValue: DATE_FIELD_FORMATS },
    MatDatepickerIntl,
  ],
  selector: 'bx-date-field',
  styleUrl: './date-field.scss',
  templateUrl: './date-field.html',
})
export class DateField {
  public readonly value = model('');
  public readonly min = input('');
  public readonly max = input('');
  public readonly disabled = input(false);
  public readonly invalid = input(false);
  public readonly required = input(false);
  protected readonly binding = injectFieldBinding('bx-date-field', this);
  protected readonly adapter = inject<DateAdapter<Date>>(DateAdapter);
  protected readonly date = computed(() => this.adapter.deserialize(this.value()));
  protected readonly minimum = computed(() => this.adapter.deserialize(this.min()));
  protected readonly maximum = computed(() => this.adapter.deserialize(this.max()));
  private readonly inputError = signal('');
  protected readonly error = computed(() => {
    const date = this.date();
    const min = this.minimum();
    const max = this.maximum();
    return (
      this.inputError() ||
      (date &&
      ((min && this.adapter.compareDate(date, min) < 0) ||
        (max && this.adapter.compareDate(date, max) > 0))
        ? 'dateField.invalidRange'
        : '')
    );
  });
  public readonly valid = computed(() => !this.error());
  protected readonly describedBy = computed(() =>
    [
      this.binding.describedBy(),
      this.binding.id + '-format',
      this.error() ? this.binding.id + '-date-error' : '',
    ]
      .filter(Boolean)
      .join(' '),
  );
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');
  private readonly dateInput = viewChild.required(MatDatepickerInput<Date>);
  private readonly locale = injectLocale();
  private readonly intl = inject(MatDatepickerIntl);
  private readonly transloco = inject(TranslocoService);

  constructor() {
    effect(() => this.adapter.setLocale(INTL_LOCALES[this.locale()]));
    this.transloco
      .selectTranslateObject<Record<string, string>>('dateField')
      .pipe(takeUntilDestroyed())
      .subscribe(labels => {
        Object.assign(this.intl, labels);
        this.intl.changes.next();
      });
    this.intl.formatYearRangeLabel = (start, end) =>
      this.transloco.translate('dateField.yearRange', { start, end });
  }

  public focus(): void {
    this.field().nativeElement.focus();
  }

  public clear(): void {
    this.dateInput().value = null;
    this.inputError.set('');
    this.value.set('');
  }

  protected update(date: Date | null): void {
    this.inputError.set('');
    if (
      !date ||
      !this.adapter.isValid(date) ||
      date.getFullYear() < 1 ||
      date.getFullYear() > 9999
    ) {
      if (this.field().nativeElement.value.trim() === '') this.value.set('');
      else this.inputError.set('dateField.invalidDate');
      return;
    }
    const min = this.minimum();
    const max = this.maximum();
    if (
      (min && this.adapter.compareDate(date, min) < 0) ||
      (max && this.adapter.compareDate(date, max) > 0)
    ) {
      this.inputError.set('dateField.invalidRange');
      return;
    }
    this.value.set(
      `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
    );
  }
}
