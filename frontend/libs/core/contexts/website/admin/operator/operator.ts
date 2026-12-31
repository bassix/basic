import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  Injector,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  apply,
  applyEach,
  disabled,
  email,
  type FieldTree,
  FormField,
  form,
  hidden,
  maxLength,
  pattern,
  type ReadonlyFieldState,
  type ReadonlyFieldTree,
  readonly,
  required,
  requiredError,
  schema,
  submit,
  type ValidationError,
  validate,
} from '@angular/forms/signals';
import {
  EMPTY_OPERATOR,
  type OperatorAdmin,
  OperatorAdminApi,
  type OperatorField,
  type OperatorRules,
  operatorRequirements,
  toApiError,
} from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Button,
  Dialog,
  FormFieldWrapper,
  Input,
  PageAnchor,
  SectionFooter,
  Select,
  type SelectOption,
  Skeleton,
  Textarea,
  ToastClearance,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, forkJoin } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';

import { fieldErrorKey, operatorViolationCode } from './field-error';
import {
  LIST_FIELDS,
  type OperatorDraft,
  PERSON_DETAILS,
  type PersonDraft,
  personDraft,
  type RowMap,
  rowMap,
  toDraft,
  toRecord,
} from './operator-draft';
import { OPERATOR_SECTIONS, TEXT_FIELDS, TEXT_SECTIONS, type TextField } from './operator-fields';
import { OperatorPreviewPanel } from './operator-preview';
import { PersonFieldset } from './person-fieldset';
import { RecipientList } from './recipient-list';

const NO_RULES: OperatorRules = {
  legalForms: [],
  offerings: [],
  required: [],
  released: [],
  conditional: [],
  rules: [],
};
/** One entry of the error summary: the invalid field, the control that carries it (if any) and what is wrong. */
interface Problem {
  readonly field: ReadonlyFieldTree<unknown>;
  readonly element: HTMLElement | undefined;
  readonly message: string;
}

/** The section that holds a list-level problem (the representatives) which has no control of its own. */
const LIST_SECTION = 'operator-people';
const ROLES = ['contactPerson', 'responsiblePerson'] as const;

/**
 * The own details of a role: switched off while the owner holds it, so neither a hint nor an earlier server violation
 * of the hidden fields keeps the form from saving.
 */
const OWN_DETAILS = schema<PersonDraft>(person => {
  for (const key of PERSON_DETAILS) {
    disabled(person[key], context => context.valueOf(person.sameAsOwner));
  }

  email(person.email);
});

/**
 * The operator page of the admin (R-32-21): every operator and legal detail in eight sections, one Signal Form over
 * `OperatorAdmin`. The matrix of the server marks required fields live by legal form, country and offering and shows
 * the § 18 MStV person only for editorial offerings; the server decides on save and its 422 violations land on their
 * fields. A live preview shows footer and legal notice of the unsaved draft. Without `operator.write` the form is
 * read-only. Leaving with unsaved changes asks first.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'unload($event)' },
  imports: [
    AdminSaveRecovery,
    Alert,
    Button,
    Dialog,
    FormField,
    FormFieldWrapper,
    Input,
    OperatorPreviewPanel,
    PersonFieldset,
    RecipientList,
    Select,
    Skeleton,
    Textarea,
    SectionFooter,
    ToastClearance,
    TranslocoPipe,
  ],
  selector: 'bx-admin-operator',
  styleUrl: './operator.scss',
  templateUrl: './operator.html',
})
export class AdminOperator {
  protected readonly saveFailure = new AdminSaveFailure();
  protected readonly canWrite = inject(AdminSession).can('operator.write');
  protected readonly state = signal<'loading' | 'failed' | 'ready'>('loading');
  protected readonly outcome = signal<'idle' | 'invalid' | 'failed'>('idle');
  protected readonly leaving = signal(false);
  protected readonly saving = signal(false);
  protected readonly sections = OPERATOR_SECTIONS;
  protected readonly textSections = TEXT_SECTIONS;
  protected readonly lists = LIST_FIELDS;

  private readonly rules = signal<OperatorRules>(NO_RULES);
  private readonly model = signal<OperatorDraft>(toDraft(EMPTY_OPERATOR));
  private readonly requirements = computed(() => operatorRequirements(this.rules(), this.model()));
  protected readonly record = computed(() => toRecord(this.model(), this.requirements().shown));
  private readonly saved = signal('');

  protected readonly form = form(this.model, path => {
    readonly(path, () => !this.canWrite);
    // a select has no read-only state of its own
    disabled(path.legalForm, () => !this.canWrite);
    disabled(path.offering, () => !this.canWrite);

    for (const { key, type } of TEXT_FIELDS) {
      required(path[key], { when: () => this.needs(key) });
      hidden(path[key], () => !this.requirements().shown.has(key));

      if (type === 'email') {
        email(path[key]);
      }
    }

    for (const [key, length] of [
      ['developerCompany', 255],
      ['developerStreet', 255],
      ['developerPostalCode', 32],
      ['developerCity', 255],
    ] as const) {
      maxLength(path[key], length);
      validate(path[key], ({ value }) =>
        Array.from(value()).some(
          character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
        )
          ? { kind: 'pattern' }
          : undefined,
      );
    }
    maxLength(path.developerEmail, 254, { message: 'email' });
    pattern(path.developerCountryCode, /^[A-Za-z]{2}$/);
    pattern(path.developerPhone, /^(?=[^0-9]*([0-9][^0-9]*){7,15}$)[0-9 +()./-]{1,64}$/);
    pattern(path.developerUrl, /^https:\/\/(?=.{1,247}$)\S+$/);
    pattern(path.website, /^https:\/\/\S+$/);
    pattern(path.countryCode, /^[A-Za-z]{2}$/);
    required(path.owner.name, { when: () => this.needs('owner') });
    email(path.owner.email);

    // a role held by the owner shows the owner's values, so its own details are not checked
    for (const role of ROLES) {
      apply(path[role], OWN_DETAILS);
      required(path[role].name, { when: () => this.needs(role) });
    }

    hidden(path.responsiblePerson, () => !this.requirements().shown.has('responsiblePerson'));
    applyEach(path.representatives, person => {
      apply(person, OWN_DETAILS);
      required(person.name);
    });
    validate(path.representatives, ({ value }) =>
      this.needs('representatives') && value().length === 0 ? requiredError() : undefined,
    );

    for (const list of LIST_FIELDS) {
      applyEach(path[list], row => {
        email(row);
        // a required list is satisfied by any address; only a list without one marks its first row
        required(row, {
          when: context =>
            context.index() === 0 &&
            this.needs(list) &&
            context.valueOf(path[list]).every(entry => entry.trim() === ''),
        });
      });
    }
  });

  /**
   * The error summary after a failed save: every field that is invalid now, in the order of the page, each with its
   * message; it shrinks while the fields are fixed.
   */
  protected readonly problems = computed<Problem[]>(() => {
    if (this.outcome() !== 'invalid') {
      return [];
    }

    const seen = new Set<unknown>();
    const problems: Problem[] = [];

    for (const { fieldTree } of this.form().errorSummary()) {
      const state = fieldTree();
      const message = this.error(state);

      if (message !== undefined && !seen.has(fieldTree)) {
        seen.add(fieldTree);
        problems.push({
          field: fieldTree,
          element: state.formFieldBindings()[0]?.element,
          message,
        });
      }
    }

    return problems;
  });

  public readonly otherDirty = input(false);
  public readonly changes = computed(() => {
    if (!this.saved()) return 0;
    const before = JSON.parse(this.saved()) as Record<string, unknown>;
    return Object.entries(this.record()).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key]),
    ).length;
  });
  public shortcut(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && !this.leaving())
      void this.onSubmit(event);
  }
  protected async discard(): Promise<void> {
    if (this.otherDirty() && !(await this.canLeave())) return;
    this.adopt(toDraft(JSON.parse(this.saved()) as OperatorAdmin));
    this.saveFailure.clear();
    this.outcome.set('idle');
  }
  protected readonly dirty = computed(
    () => this.state() === 'ready' && JSON.stringify(this.record()) !== this.saved(),
  );
  protected readonly legalForms = computed(() =>
    this.options('legalForm', this.rules().legalForms),
  );
  protected readonly offerings = computed(() => this.options('offering', this.rules().offerings));

  protected readonly anchor = inject(PageAnchor);
  private readonly summary = viewChild<ElementRef<HTMLElement>>('summary');
  private readonly injector = inject(Injector);
  private readonly api = inject(OperatorAdminApi);
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private decide: ((leave: boolean) => void) | null = null;
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
    this.load();
  }

  /** The route asks before it leaves the page (`canDeactivate`); unchanged data leaves at once. */
  public canLeave(): boolean | Promise<boolean> {
    if (!this.dirty()) {
      return true;
    }

    this.leaving.set(true);

    return new Promise(resolve => (this.decide = resolve));
  }

  protected load(): void {
    this.state.set('loading');
    forkJoin([this.api.get(), this.api.rules()]).subscribe({
      next: ([record, rules]) => {
        this.rules.set(rules);
        this.adopt(toDraft(record));
        this.outcome.set('idle');
        this.state.set('ready');
        const fragment = this.host.ownerDocument.defaultView?.location.hash.slice(1);
        if (fragment && this.sections.some(section => 'operator-' + section === fragment)) {
          afterNextRender(() => this.jump(new Event('click'), fragment), {
            injector: this.injector,
          });
        }
      },
      error: () => this.state.set('failed'),
    });
  }

  protected text(key: TextField): FieldTree<string> {
    return this.form[key];
  }

  protected error(state: ReadonlyFieldState<unknown>): string | undefined {
    const key = fieldErrorKey(state);

    this.lang();

    return key === undefined ? undefined : this.transloco.translate(key);
  }

  /** The name of the field in the summary: its role or group, then its label (`Owner: Name`). */
  protected label(problem: Problem): string {
    this.lang();

    const { element } = problem;

    if (element === undefined) {
      return this.transloco.translate<string>('admin.operator.role.representative', { number: 1 });
    }

    const text = (node: Element | null | undefined): string =>
      (node?.textContent ?? '').replace(/\s*\*\s*$/, '').trim();
    const label = text(element.closest('bx-form-field')?.querySelector('label'));
    const group = text(element.closest('fieldset')?.querySelector('legend'));

    return group === '' ? label : `${group}: ${label}`;
  }

  protected href(problem: Problem): string {
    return this.anchor.href(
      problem.element?.querySelector('input, select, textarea')?.id ?? LIST_SECTION,
    );
  }

  /** A summary link focuses the control of its field (the heading of the people section for the list). */
  protected show(event: Event, problem: Problem): void {
    event.preventDefault();

    if (problem.element === undefined) {
      this.jump(event, LIST_SECTION);
    } else {
      problem.field().focusBoundControl();
    }
  }

  /** A section link moves the focus to the heading of the section, so the keyboard continues there. */
  protected jump(event: Event, id: string): void {
    event.preventDefault();

    const heading = this.host.querySelector<HTMLElement>(`#${id}`);

    heading?.setAttribute('tabindex', '-1');
    heading?.focus();
  }

  protected addRepresentative(): void {
    this.form.representatives().value.update(people => [...people, personDraft(null)]);
  }

  protected removeRepresentative(index: number): void {
    this.form.representatives().value.update(people => people.filter((_, row) => row !== index));
  }

  protected answer(leave: boolean): void {
    this.decide?.(leave);
    this.decide = null;
    this.leaving.set(false);
  }

  protected unload(event: BeforeUnloadEvent): void {
    if (this.dirty()) {
      event.preventDefault();
    }
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();

    if (!this.canWrite || this.saving()) {
      return;
    }

    this.outcome.set('idle');
    this.saveFailure.clear();
    this.saving.set(true);

    try {
      await submit(this.form, { action: () => this.send() });
    } finally {
      this.saving.set(false);
    }

    if (!this.destroyed && this.form().invalid()) {
      this.outcome.update(outcome => (outcome === 'failed' ? outcome : 'invalid'));
      // the summary takes the focus first (screen readers read it), its links lead to the fields
      afterNextRender(() => this.summary()?.nativeElement.focus(), { injector: this.injector });
    }
  }

  private async send(): Promise<ValidationError.WithOptionalFieldTree[] | undefined> {
    const sent = JSON.stringify(this.record());
    const rows = rowMap(this.model());

    try {
      const stored = await firstValueFrom(
        adminMutation(this.api.save(JSON.parse(sent) as OperatorAdmin), {
          failure: this.saveFailure,
          reload: () => this.load(),
          retry: () => this.onSubmit(new Event('submit')),
        }),
      );

      // input made while the save was on its way stays, and stays unsaved
      if (JSON.stringify(this.record()) === sent) {
        this.adopt(toDraft(stored));
      } else {
        this.saved.set(sent);
      }

      this.toasts.show(this.transloco.translate('admin.operator.saved'), {
        kind: 'success',
        snackbar: true,
      });

      return undefined;
    } catch (error: unknown) {
      if (
        this.saveFailure.capture(
          error,
          () => this.onSubmit(new Event('submit')),
          () => this.load(),
        )
      )
        return;
      const failure = toApiError(error);

      if (failure.status !== 422 || failure.violations.length === 0) {
        this.outcome.set('failed');

        return undefined;
      }

      return failure.violations.map(violation => ({
        kind: 'server',
        message: operatorViolationCode(violation.field, violation.code),
        fieldTree: this.target(violation.field, rows),
      }));
    }
  }

  /**
   * The field of a violation path; a list index of the sent record points at the form row it came from, a person at
   * its name, a list at its first row.
   */
  private target(path: string, rows: RowMap): FieldTree<unknown> {
    let node: FieldTree<unknown> = this.form;
    const [list, index, ...rest] = path.split('.');
    const row =
      list !== undefined && list in rows && index !== undefined && /^\d+$/.test(index)
        ? rows[list as keyof RowMap][Number(index)]
        : undefined;
    const segments = row === undefined ? path.split('.') : [list ?? '', String(row), ...rest];

    for (const segment of segments) {
      const next: unknown = (node as unknown as Record<string, unknown>)[segment];

      if (typeof next !== 'function') {
        break;
      }

      node = next as FieldTree<unknown>;
    }

    const value = node().value();
    const tree = node as unknown as Record<string, FieldTree<unknown> | undefined>;

    if (Array.isArray(value)) {
      return tree['0'] ?? node;
    }

    return typeof value === 'object' && value !== null && 'sameAsOwner' in value
      ? (tree['name'] ?? node)
      : node;
  }

  private adopt(draft: OperatorDraft): void {
    this.model.set(draft);
    this.form().reset();
    this.saved.set(JSON.stringify(this.record()));
  }

  private needs(field: OperatorField): boolean {
    return this.requirements().required.has(field);
  }

  private options(group: string, values: readonly string[]): SelectOption[] {
    this.lang();

    return values.map(value => {
      const key = `admin.operator.${group}.${value}`;
      const label = this.transloco.translate(key);

      return { value, label: label === key ? value : label };
    });
  }
}
