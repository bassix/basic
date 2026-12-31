import {
  afterRenderEffect,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Alert, Button, Checkbox, Dialog } from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

type AccountAction = 'deactivate' | 'reactivate' | 'trash' | 'restore' | 'delete' | 'invite';

export function accountActionLabel(action: AccountAction): string {
  switch (action) {
    case 'trash':
      return 'admin.trash.move';
    case 'restore':
      return 'admin.trash.restore';
    case 'delete':
      return 'admin.trash.purge';
    default:
      return 'admin.customers.action.' + action;
  }
}

/** A single confirmation for row and bulk actions; the caller retains it on a refusal. */
@Component({
  selector: 'bx-account-confirm',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, Button, Checkbox, Dialog, TranslocoPipe],
  templateUrl: './account-confirm.html',
  styleUrl: './account-confirm.scss',
})
export class AccountConfirm {
  public readonly open = model(false);
  public readonly action = input.required<AccountAction>();
  public readonly name = input('');
  /** Single-record wording when the subject differs from the default account. */
  public readonly singleTitle = input<string | null>(null);
  public readonly singleText = input<string | null>(null);
  public readonly email = input('');
  public readonly count = input(1);
  public readonly bulk = input(false);
  public readonly busy = input(false);
  /**
   * While `busy` the dialog cannot be dismissed, so nothing is changed behind it before the answer arrives. A caller
   * says `dismissable` only where a late answer leaves the page anyway, as after a permanent deletion.
   */
  public readonly dismissable = input(false, { transform: booleanAttribute });
  public readonly error = input<string | null>(null);
  /** What the message of `error` names, such as the time to wait. */
  public readonly errorParams = input<Readonly<Record<string, string>>>({});
  /** The text group under `admin` that holds the action texts and the conflict text of the caller. */
  public readonly scope = input('customers');
  /** The caller knows that the record is gone or changed, whatever the text of its error says. */
  public readonly outdated = input(false);
  public readonly confirmed = output<boolean>();
  public readonly reloadRequested = output<void>();
  public readonly closed = output<void>();
  protected readonly notify = signal(false);
  protected readonly actionLabel = accountActionLabel;
  private readonly texts = inject(TranslocoService);
  protected readonly heading = computed(() =>
    this.bulk()
      ? 'admin.selection.confirmation.' +
        new Intl.PluralRules(this.texts.getActiveLang()).select(this.count())
      : this.action() === 'trash'
        ? 'admin.trash.confirmMoveTitle'
        : this.action() === 'restore'
          ? 'admin.trash.confirmRestoreTitle'
          : this.action() === 'delete'
            ? 'admin.trash.confirmPurgeTitle'
            : this.action() === 'invite'
              ? 'admin.customers.inviteAgain.title'
              : `admin.customers.${this.action()}.title`,
  );
  protected readonly text = computed(
    () => `admin.${this.scope()}.${this.action()}.${this.bulk() ? 'bulkText' : 'text'}`,
  );
  protected readonly stale = computed(
    () => this.outdated() || this.error() === `admin.${this.scope()}.conflict`,
  );
  private readonly reload = viewChild<unknown, ElementRef<HTMLElement>>('reload', {
    read: ElementRef,
  });

  constructor() {
    afterRenderEffect(() => {
      if (this.open() && !this.busy()) {
        this.reload()?.nativeElement.querySelector('button')?.focus();
      }
    });
  }

  protected reset(): void {
    this.notify.set(false);
    this.closed.emit();
  }
}
