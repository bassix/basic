import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { FormField, form, maxLength, submit, type ValidationError } from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ModuleState, toApiError } from '@basic/api';
import {
  ActionBarLink,
  AdminSaveRecovery,
  Alert,
  Badge,
  BusyFields,
  Button,
  Chip,
  Dialog,
  EmptyState,
  ErrorState,
  FormatDate,
  FormFieldWrapper,
  Input,
  Pagination,
  Select,
  Skeleton,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { afterAnswer, focusResult } from '@basic/contexts/accounts/forms';
import {
  AddressApi,
  type CustomerAccount,
  type CustomerAction,
  CustomersApi,
} from '@basic/contexts/customers/api';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import { isKnownLocale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { CustomerAddress } from '../../public/customer-address/customer-address';
import {
  alsoStaff,
  CUSTOMER_ACTIONS,
  CUSTOMER_TONES,
  customerActionDisabled,
  customerActionLabel,
  customerActions,
  customerName,
  customerRefusal,
  saveExport,
} from '../customer-data';
import { CustomerLanguages } from '../customer-languages';
import { focusHeadingIfLost } from '../customer-list-focus';
import { customerListState } from '../customer-list-state';
import { CustomerModelState } from '../customer-model';
import { CustomerModuleNotice } from '../customer-module-notice/customer-module-notice';
import { CustomerNumber } from '../customer-number/customer-number';
import {
  type CustomerOperationOutcome,
  CustomerOperations,
} from '../customer-operations/customer-operations';
import { personListState } from '../person-list-state';

@Component({
  selector: 'bx-customer-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'unload($event)' },
  imports: [
    CustomerNumber,
    BusyFields,
    ActionBarLink,
    CustomerAddress,
    Badge,
    Pagination,
    EmptyState,
    ErrorState,
    AdminPageActions,
    AdminSaveRecovery,
    Alert,
    Button,
    Chip,
    Dialog,
    FormField,
    FormFieldWrapper,
    FormatDate,
    Input,
    Select,
    Skeleton,
    RouterLink,
    CustomerOperations,
    CustomerModuleNotice,
    TranslocoPipe,
  ],
  templateUrl: './customer-detail.html',
  styleUrl: './customer-detail.scss',
})
export class CustomerDetail {
  protected readonly saveFailure = new AdminSaveFailure();
  protected readonly actionLabel = customerActionLabel;
  protected readonly session = inject(AdminSession);
  private readonly directory = inject(CustomerModelState);
  protected readonly accounts = this.directory.accounts;
  protected readonly modules = inject(ModuleState);
  private readonly addressesApi = inject(AddressApi);
  protected readonly addressPage = signal(1);
  protected readonly addresses = rxResource({
    params: () =>
      this.modules.active('customers') && this.session.can('customers.read') && this.account()
        ? {
            id: this.account()?.id,
            page: this.addressPage(),
            generation: this.session.generation(),
          }
        : undefined,
    stream: ({ params }) => this.addressesApi.list(params.page, params.id),
  });
  protected count(n: number): string {
    const lang = this.text.getActiveLang();
    return this.text.translate('addresses.count.' + new Intl.PluralRules(lang).select(n), {
      count: new Intl.NumberFormat(lang).format(n),
    });
  }
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(CustomersApi);
  private readonly text = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly document = inject(DOCUMENT);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  private readonly filters = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  protected readonly back = computed(() => {
    const params = this.filters();
    return this.directory.value() === 'person'
      ? personListState(params, this.accounts())
      : customerListState(params);
  });
  /** Which customer of which session: a replaced account object with the same rights reads nothing again. */
  private readonly asked = computed(
    () =>
      this.session.can('customers.read')
        ? { id: this.params().get('id') ?? '', generation: this.session.generation() }
        : undefined,
    { equal: (a, b) => a?.id === b?.id && a?.generation === b?.generation },
  );
  protected readonly page = rxResource({
    params: () => this.asked(),
    stream: ({ params }) => this.api.one(params.id),
  });
  protected readonly account = computed(() =>
    this.page.hasValue() && !this.page.error() && !this.page.isLoading() ? this.page.value() : null,
  );
  protected readonly draft = signal({ displayName: '', locale: 'en' });
  protected readonly fields = form(this.draft, path => maxLength(path.displayName, 100));
  protected readonly dirty = computed(() => {
    const account = this.account();
    return (
      account !== null &&
      (this.draft().displayName !== (account.displayName ?? '') ||
        this.draft().locale !== account.locale)
    );
  });
  protected readonly language = new CustomerLanguages();
  protected readonly name = customerName;
  protected readonly staff = alsoStaff;
  protected readonly tones = CUSTOMER_TONES;
  /** Counts the customers this page showed one after the other: an answer belongs to the visit that sent it. */
  private readonly visit = signal(0);
  /** The visit whose request runs: a request for one customer does not lock the page of the next one. */
  private readonly busyVisit = signal<number | null>(null);
  protected readonly busy = computed(() => this.busyVisit() === this.visit());
  private focusWanted = false;
  private stayed = false;
  private left: Promise<void> = Promise.resolve();
  private settleLeft: (() => void) | null = null;
  protected readonly failure = signal<string | null>(null);
  protected readonly action = signal<CustomerAction>('deactivate');
  protected readonly confirming = signal(false);
  protected readonly leaving = signal(false);
  private decide: ((answer: boolean) => void) | null = null;
  protected readonly actions = computed(() => {
    const account = this.account();
    return account
      ? customerActions(account, this.accounts()).filter(
          // Off modules withhold feature grants; erasure holders still see the disabled actions.
          action =>
            this.session.can(CUSTOMER_ACTIONS[action]) ||
            (this.disabled(action) && this.session.can('customers.delete')),
        )
      : [];
  });
  protected readonly editable = computed(
    () =>
      this.modules.active('customers') &&
      this.account()?.status !== 'trash' &&
      this.session.can('customers.write'),
  );
  protected disabled(action: CustomerAction): boolean {
    return customerActionDisabled(action, this.modules.active('customers'));
  }

  constructor() {
    effect(() => {
      const account = this.account();
      if (!account) return;
      untracked(() => {
        this.fields().reset({ displayName: account.displayName ?? '', locale: account.locale });
        if (this.focusWanted) this.keepFocus();
        this.focusWanted = false;
      });
    });
    // A question for a right that is gone is over.
    effect(() => {
      if (this.account() && !this.actions().includes(this.action()))
        untracked(() => this.confirming.set(false));
    });
    // The router keeps this component when only the id changes: what was said about one customer must not follow
    // the user to the next one.
    effect(() => {
      this.params().get('id');
      untracked(() => {
        this.visit.update(visit => visit + 1);
        this.failure.set(null);
        this.saveFailure.clear();
        this.confirming.set(false);
      });
    });
  }
  private readonly numberEditor = viewChild(CustomerNumber);
  protected readonly discardNumber = (): Promise<boolean> => this.ask();
  public canLeave(): boolean | Promise<boolean> {
    return this.dirty() || this.numberEditor()?.unsaved() ? this.ask() : true;
  }
  /** The question before unsaved input is thrown away: on leaving, on reading again and before an action. */
  private ask(): Promise<boolean> {
    this.decide?.(false);
    this.leaving.set(true);
    this.left = new Promise(resolve => {
      this.settleLeft = resolve;
    });
    return new Promise(resolve => {
      this.decide = resolve;
    });
  }
  private keepFocus(): void {
    afterAnswer(this.destroy, () => focusHeadingIfLost(this.host));
  }
  /** The leave question has closed and the focus is back on its opener. */
  protected leaveClosed(): void {
    this.settleLeft?.();
    this.settleLeft = null;
    if (this.stayed) this.keepFocus();
  }
  protected answer(answer: boolean): void {
    this.stayed = !answer;
    this.decide?.(answer);
    this.decide = null;
    this.leaving.set(false);
  }
  protected unload(event: BeforeUnloadEvent): void {
    if (this.dirty() || this.numberEditor()?.unsaved()) event.preventDefault();
  }
  /** The action reads the customer again, which replaces the form: unsaved input is asked about first. */
  protected async confirm(action: CustomerAction): Promise<void> {
    const open = (): void => {
      this.action.set(action);
      this.confirming.set(true);
    };
    const account = this.account();
    if (!account || !this.dirty()) return open();
    if (!(await this.ask())) return;
    this.fields().reset({ displayName: account.displayName ?? '', locale: account.locale });
    // One dialog at a time: the action dialog would give the focus back to "Discard changes".
    const visit = this.visit();
    await this.left;
    if (!this.destroy.destroyed && visit === this.visit()) open();
  }
  protected changed(outcome: CustomerOperationOutcome): void {
    if (outcome.action === 'delete') {
      void this.router.navigate(['/customers'], {
        queryParams: { ...this.back().params, view: 'trash' },
      });
      return;
    }
    // Typed after the action began: it stays, and reading again asks first.
    if (this.dirty()) {
      this.failure.set(customerRefusal('version_conflict', this.accounts()));
      return;
    }
    this.focusWanted = true;
    this.page.reload();
  }
  /** Reads the customer again, which replaces the form: unsaved input is asked about first. */
  protected async reload(): Promise<void> {
    if (this.dirty() && !(await this.ask())) return;
    this.failure.set(null);
    this.page.reload();
  }
  protected fieldError(field: 'displayName' | 'locale'): string | undefined {
    return this.fields[field]().touched() && this.fields[field]().invalid()
      ? this.text.translate('admin.users.error.invalid')
      : undefined;
  }
  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy() || !this.editable()) return;
    this.saveFailure.clear();
    this.failure.set(null);
    await submit(this.fields, {
      action: () => this.send(),
      onInvalid: () => focusResult(this.host, this.destroy, '[aria-invalid="true"]'),
    });
  }
  /**
   * Whether the page still shows the visit that sends a request now. The same customer opened again is another visit:
   * its form was read anew and knows nothing of the request. The id speaks for the moment in which the route has
   * changed and the visit is not counted yet.
   */
  private visiting(account: CustomerAccount): () => boolean {
    const generation = this.session.generation();
    const visit = this.visit();
    return () =>
      !this.destroy.destroyed &&
      generation === this.session.generation() &&
      visit === this.visit() &&
      this.params().get('id') === account.id;
  }
  private async send(): Promise<ValidationError.WithOptionalFieldTree[] | undefined> {
    const account = this.account();
    const locale = this.draft().locale;
    if (!account || !isKnownLocale(locale)) return undefined;
    const visit = this.visit();
    const current = this.visiting(account);
    this.busyVisit.set(visit);
    try {
      const updated = await firstValueFrom(
        adminMutation(this.api.edit(account, this.draft().displayName.trim() || null, locale), {
          failure: this.saveFailure,
          current,
          retry: () => this.save(new Event('submit')),
        }),
      );
      if (!current()) return undefined;
      this.focusWanted = true;
      this.page.set(updated);
      this.toasts.show(this.text.translate('admin.customers.saved'), {
        kind: 'success',
        snackbar: true,
      });
    } catch (error: unknown) {
      // The answer belongs to the visit that sent it; on the page of another one it says nothing.
      if (!current()) return undefined;
      if (this.saveFailure.capture(error, () => this.save(new Event('submit')))) return;

      const failure = toApiError(error);
      this.failure.set(customerRefusal(failure.code, this.accounts()));
      focusResult(
        this.host,
        this.destroy,
        failure.violations.length ? '[aria-invalid="true"]' : '[role="alert"]',
      );
      return failure.violations.flatMap(violation =>
        violation.field === 'displayName' || violation.field === 'locale'
          ? [{ kind: 'server', message: violation.code, fieldTree: this.fields[violation.field] }]
          : [],
      );
    } finally {
      if (this.busyVisit() === visit) this.busyVisit.set(null);
    }
    return undefined;
  }
  protected async download(account: CustomerAccount): Promise<void> {
    if (this.busy()) return;
    const generation = this.session.generation();
    const visit = this.visit();
    const current = this.visiting(account);
    this.busyVisit.set(visit);
    this.failure.set(null);
    try {
      const data = await firstValueFrom(this.api.export(account.id));
      if (this.destroy.destroyed || generation !== this.session.generation()) return;
      saveExport(this.document, data, 'customer-account.json');
    } catch {
      if (this.destroy.destroyed || generation !== this.session.generation()) return;
      const failed = 'admin.customers.exportFailed';
      if (current()) this.failure.set(failed);
      else
        this.toasts.show(customerName(account) + ': ' + this.text.translate(failed), {
          kind: 'error',
        });
    } finally {
      if (this.busyVisit() === visit) this.busyVisit.set(null);
    }
  }
}
