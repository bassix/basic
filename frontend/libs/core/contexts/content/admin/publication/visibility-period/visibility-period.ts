import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  Injector,
  inject,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { Alert, Button, FormFieldWrapper, Input } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { publicationTime, publicationTimestamp } from '../publication-time';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.compact]': 'compact()' },
  imports: [Alert, Button, FormFieldWrapper, Input, TranslocoPipe],
  selector: 'bx-visibility-period',
  templateUrl: './visibility-period.html',
  styleUrl: './visibility-period.scss',
})
export class VisibilityPeriod {
  public readonly from = model<string | null>(null);
  public readonly until = model<string | null>(null);
  public readonly disabled = input(false);
  public readonly compact = input(false);
  public readonly subject = input<'content' | 'block'>('content');
  public readonly fromError = input<string>();
  public readonly untilError = input<string>();
  public readonly edited = output<void>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private readonly invalid = signal<Readonly<Record<string, string | undefined>>>({});
  protected readonly opened = signal(false);
  protected readonly open = computed(
    () => this.opened() || this.from() !== null || this.until() !== null,
  );
  protected readonly time = publicationTime;
  protected readonly sides = ['from', 'until'] as const;
  protected readonly zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  protected readonly past = computed(() => Date.parse(this.until() ?? '') <= Date.now());
  protected error(side: 'from' | 'until'): string | undefined {
    const code = this.invalid()[side] ?? (side === 'from' ? this.fromError() : this.untilError());
    return code === undefined
      ? undefined
      : `admin.blog.period.${code === 'not_after_from' ? 'notAfter' : 'invalid'}`;
  }
  protected set(side: 'from' | 'until', event: Event): void {
    const field = event.target as HTMLInputElement;
    const instant = publicationTimestamp(field.value, this[side]());
    const invalid = instant === undefined || field.validity.badInput;
    this.invalid.update(errors => ({ ...errors, [side]: invalid ? 'invalid' : undefined }));
    if (!invalid && instant !== undefined) this[side].set(instant);
    this.edited.emit();
  }
  public validate(): boolean {
    const errors: Record<string, string> = {};
    for (const side of this.sides) {
      if (
        this.invalid()[side] === 'invalid' ||
        this.host.querySelector<HTMLInputElement>(`.${side} input`)?.validity.badInput
      )
        errors[side] = 'invalid';
    }
    if (
      this.from() !== null &&
      this.until() !== null &&
      Date.parse(this.until() ?? '') <= Date.parse(this.from() ?? '')
    )
      errors['until'] = 'not_after_from';
    this.invalid.set(errors);
    const side = Object.keys(errors)[0];
    if (side !== undefined) this.host.querySelector<HTMLInputElement>(`.${side} input`)?.focus();
    return side === undefined;
  }
  protected toggle(remove = false): void {
    if (remove) {
      this.from.set(null);
      this.until.set(null);
      this.invalid.set({});
      this.edited.emit();
    }
    this.opened.set(!remove);
    afterNextRender(
      () =>
        this.host.querySelector<HTMLElement>(remove ? '.folded button' : '.from input')?.focus(),
      { injector: this.injector },
    );
  }
}
