import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormField, form, pattern, required } from '@angular/forms/signals';
import { toApiError } from '@basic/api';
import {
  Alert,
  BusyFields,
  Button,
  Dialog,
  FormFieldWrapper,
  Input,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { focusResult } from '@basic/contexts/accounts/forms';
import { PeopleApi, type PersonRevision } from '@basic/contexts/customers/api';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { adminMutation } from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { personFailure, personOutdated } from '../person-data';

@Component({
  selector: 'bx-customer-number',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, BusyFields, Button, Dialog, FormField, FormFieldWrapper, Input, TranslocoPipe],
  styleUrl: './customer-number.scss',
  templateUrl: './customer-number.html',
})
export class CustomerNumber {
  public readonly customer = input.required<PersonRevision>();
  public readonly legacy = input(false);
  public readonly disabled = input(false);
  public readonly discard = input.required<() => Promise<boolean>>();
  public readonly refresh = output<void>();
  protected readonly opened = signal(false);
  protected readonly busy = signal(false);
  protected readonly failure = signal('');
  protected readonly stale = signal(false);
  protected readonly draft = form(signal({ number: '' }), path => {
    required(path.number);
    pattern(path.number, /^[a-zA-Z0-9-]{1,20}$/);
  });
  private readonly api = inject(PeopleApi);
  private readonly session = inject(AdminSession);
  private readonly text = inject(TranslocoService);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private target?: PersonRevision;

  public unsaved(): boolean {
    return this.opened() && (this.busy() || this.draft().dirty());
  }
  protected readonly guard = (): boolean | Promise<boolean> => !this.unsaved() || this.discard()();
  protected async cancel(): Promise<void> {
    if (await this.guard()) this.opened.set(false);
  }
  protected start(): void {
    this.target = this.customer();
    this.draft().reset({ number: '' });
    this.failure.set('');
    this.stale.set(false);
    this.opened.set(true);
  }
  protected async reload(): Promise<void> {
    if (await this.guard()) this.finish();
  }
  private finish(): void {
    this.opened.set(false);
    this.refresh.emit();
  }
  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const target = this.target;
    if (
      !target ||
      this.busy() ||
      this.disabled() ||
      this.stale() ||
      !this.session.can('customers.write')
    )
      return;
    this.failure.set('');
    if (this.draft().invalid()) {
      this.draft.number().markAsTouched();
      focusResult(this.host, this.destroy, 'input');
      return;
    }
    const generation = this.session.generation();
    const current = (): boolean =>
      !this.destroy.destroyed &&
      this.customer().id === target.id &&
      generation === this.session.generation();
    this.busy.set(true);
    try {
      await firstValueFrom(
        adminMutation(
          this.api.correctNumber(target, this.legacy(), this.draft.number().value().toUpperCase()),
          'outcome',
        ),
      );
      if (!current()) return;
      this.toast.show(this.text.translate('admin.customers.saved'), { kind: 'success' });
      this.finish();
    } catch (error: unknown) {
      if (!current()) return;
      const used = toApiError(error).violations.some(
        v => v.field === 'customerNumber' && v.code === 'duplicate',
      );
      this.stale.set(!used && personOutdated(error));
      this.failure.set(used ? 'admin.people.number.used' : personFailure(error));
      focusResult(this.host, this.destroy, used ? 'input' : '[role="alert"]');
    } finally {
      this.busy.set(false);
    }
  }
}
