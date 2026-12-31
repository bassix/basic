import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  linkedSignal,
  model,
  output,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormField, form, submit, type ValidationError } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { type ApiError, toApiError } from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  BusyFields,
  Button,
  Checkbox,
  Dialog,
  FormFieldWrapper,
  Input,
  Select,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { focusResult } from '@basic/contexts/accounts/forms';
import {
  PeopleApi,
  type PersonInvitation,
  type PersonRevision,
} from '@basic/contexts/customers/api';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, type Observable } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
  outcomeUnknown,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { CustomerLanguages } from '../customer-languages';
import { personKindOptions, personName, personRefusal } from '../person-data';
import {
  EMPTY_PERSON,
  type PersonField,
  personFieldError,
  personFields,
  personSchema,
  personTaken,
  personViolations,
  type TakenAddress,
} from '../person-form';

function lostKey(failure: ApiError): string {
  if (outcomeUnknown(failure)) return 'admin.selection.reason.unknown';
  if (failure.code === 'registration_closed' || failure.code === 'rate_limited')
    return personRefusal(failure.code);
  return personTaken(failure)?.text ?? 'admin.users.toast.failed';
}

/**
 * Staff add a customer (plan 31, R-31-01): without a sign-in and without a mail, or with an invitation to an account.
 * What they enter here is shown to an invited customer only when they say so (R-31-73).
 */
@Component({
  selector: 'bx-person-create',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'unload($event)' },
  imports: [
    BusyFields,
    Alert,
    AdminSaveRecovery,
    Button,
    Checkbox,
    Dialog,
    FormField,
    FormFieldWrapper,
    Input,
    Select,
    RouterLink,
    TranslocoPipe,
  ],
  templateUrl: './person-create.html',
  styleUrl: './person-create.scss',
})
export class PersonCreateDialog {
  protected readonly saveFailure = new AdminSaveFailure();
  public readonly open = model(false);
  /** The customer gets an account and the mail with the link to a password. */
  public readonly accounts = input(false);
  public readonly invite = input(false);
  public readonly created = output<PersonRevision & { readonly invited?: boolean }>();
  protected readonly share = signal(false);
  protected readonly draft = form(signal({ ...EMPTY_PERSON }), path =>
    personSchema(path, () => this.invite()),
  );
  protected readonly company = computed(() => this.draft.kind().value() === 'company');
  protected readonly adding = signal(false);
  protected readonly showPerson = computed(() => {
    const values = this.draft().value();
    return (
      !this.company() ||
      this.invite() ||
      this.adding() ||
      Boolean(
        values.firstName || values.lastName || values.email || values.locale || values.function,
      )
    );
  });
  protected addPerson(): void {
    this.adding.set(true);
    focusResult(this.host, this.destroy, 'input[name$="firstName"]');
  }
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** What the server said about the address; it is over once the address is another one. */
  protected readonly taken = linkedSignal<TakenAddress | null>(() => {
    this.draft.email().value();
    return null;
  });
  private readonly lang = toSignal(inject(TranslocoService).langChanges$);
  protected readonly kindOptions = computed(() => {
    this.lang();
    return personKindOptions(key => this.text.translate(key));
  });
  protected readonly language = new CustomerLanguages();
  private readonly api = inject(PeopleApi);
  private readonly session = inject(AdminSession);
  private readonly text = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly destroy = inject(DestroyRef);
  private opening = 0;

  protected fieldError(field: PersonField): string | undefined {
    const key = personFieldError(this.draft, field, this.accounts());
    return key ? this.text.translate(key) : undefined;
  }
  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.saveFailure.clear();
    this.error.set(null);
    this.taken.set(null);
    await submit(this.draft, {
      action: () => this.send(),
      onInvalid: () => focusResult(this.host, this.destroy, '[aria-invalid="true"]'),
    });
  }
  protected readonly leaving = signal(false);
  private decide: ((answer: boolean) => void) | null = null;
  /** An open form with input, or whose request runs, is not thrown away without a question. */
  private unsaved(): boolean {
    return this.open() && (this.busy() || this.draft().dirty() || this.share());
  }
  protected unload(event: BeforeUnloadEvent): void {
    if (this.unsaved()) event.preventDefault();
  }
  public canLeave(): boolean | Promise<boolean> {
    if (!this.unsaved()) return true;
    this.decide?.(false);
    this.leaving.set(true);
    return new Promise(resolve => {
      this.decide = resolve;
    });
  }
  protected answer(answer: boolean): void {
    this.decide?.(answer);
    this.decide = null;
    this.leaving.set(false);
  }
  protected readonly guardClose = (): boolean | Promise<boolean> => this.canLeave();
  protected async cancel(): Promise<void> {
    if (await this.canLeave()) this.close();
  }
  protected close(): void {
    this.saveFailure.clear();
    this.opening += 1;
    this.open.set(false);
    this.error.set(null);
    this.taken.set(null);
    this.share.set(false);
    this.adding.set(false);
    this.draft().reset({ ...EMPTY_PERSON });
  }
  private async send(): Promise<ValidationError.WithOptionalFieldTree[] | undefined> {
    const opening = this.opening;
    const generation = this.session.generation();
    const current = (): boolean =>
      !this.destroy.destroyed &&
      opening === this.opening &&
      generation === this.session.generation();
    const fields = personFields(this.draft().value());
    const invite = this.invite();
    this.busy.set(true);
    try {
      const asked: Observable<PersonRevision> = invite
        ? this.api.invite({ ...(fields as Omit<PersonInvitation, 'share'>), share: this.share() })
        : this.api.create(fields);
      const person = await firstValueFrom(
        adminMutation(asked, {
          failure: this.saveFailure,
          current,
          retry: () => this.save(new Event('submit')),
        }),
      );
      // The customer exists also when the dialog was closed meanwhile: the list is told either way.
      if (!this.destroy.destroyed && generation === this.session.generation())
        this.created.emit(
          current() ? { ...person, invited: invite } : { id: person.id, version: person.version },
        );
      if (current()) this.close();
      if (generation === this.session.generation())
        this.toasts.show(
          this.text.translate(
            invite
              ? 'admin.users.toast.invited'
              : person.customerNumber
                ? 'admin.people.number.added'
                : 'admin.people.create.created',
            {
              name: personName(fields),
              number: person.customerNumber,
            },
          ),
          { kind: 'success', snackbar: true },
        );
    } catch (error: unknown) {
      const failure = toApiError(error);
      // The form is gone: what became of it is said where the person is now.
      if (this.destroy.destroyed && generation === this.session.generation())
        this.toasts.show(this.text.translate(lostKey(failure)), { kind: 'error' });
      if (!current() || this.saveFailure.told()) return undefined;
      const taken = personTaken(failure);
      if (taken) this.taken.set(taken);
      else if (failure.violations.length) {
        const violations = personViolations(failure, this.draft);
        if (violations.length) {
          focusResult(this.host, this.destroy, '[aria-invalid="true"]');
          return violations;
        }
        this.error.set('admin.users.failed');
      } else this.error.set(personRefusal(failure.code));
      focusResult(this.host, this.destroy, '[role="alert"]');
    } finally {
      this.busy.set(false);
    }
    return undefined;
  }
}
