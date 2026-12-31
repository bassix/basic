import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { type FieldTree, FormField } from '@angular/forms/signals';
import { Button, FormFieldWrapper, IconButton, Input } from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { fieldErrorKey } from './field-error';

/**
 * A list of internal addresses (R-32-21, R-95-07): one e-mail field per row, a row is added and removed, and one row
 * always stays to type into. Empty rows are dropped when the record is saved.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, FormField, FormFieldWrapper, IconButton, Input, TranslocoPipe],
  selector: 'bx-recipient-list',
  styleUrl: './recipient-list.scss',
  templateUrl: './recipient-list.html',
})
export class RecipientList {
  public readonly list = input.required<FieldTree<string[]>>();
  public readonly label = input.required<string>();

  protected readonly locked = computed(() => this.list()().readonly());

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$);

  protected error(index: number): string | undefined {
    const key = fieldErrorKey(this.list()[index]?.() ?? this.list()());

    this.lang();

    return key === undefined ? undefined : this.transloco.translate(key);
  }

  protected add(): void {
    this.list()().value.update(rows => [...rows, '']);
    setTimeout(() => this.host.querySelector<HTMLInputElement>('.row:last-of-type input')?.focus());
  }

  protected remove(index: number): void {
    this.list()().value.update(rows => rows.filter((_, row) => row !== index));
    setTimeout(() => this.host.querySelector<HTMLElement>('.add button')?.focus());
  }
}
