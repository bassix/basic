import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  ElementRef,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toApiError } from '@basic/api';
import { Alert, Button, Dialog, FormatDate, RateLimitNotice } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { focusResult } from '@basic/contexts/accounts/forms';
import { PeopleApi, type PersonCustomer } from '@basic/contexts/customers/api';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { EXPORT_RETRY_SECONDS, type LeftOut, leftOut, saveExport } from '../customer-data';
import { personName } from '../person-data';
import { PersonMentions } from '../person-mentions/person-mentions';

/**
 * Staff save what is stored about one contact person of a company, without the others (plan 31, R-31-130). The file
 * is of the record on the screen: its version is always named.
 */
@Component({
  selector: 'bx-person-export',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, Button, Dialog, FormatDate, PersonMentions, RateLimitNotice, TranslocoPipe],
  templateUrl: './person-export.html',
})
export class PersonExport {
  public readonly open = model(false);
  /** The company with the person who asked as its main person. */
  public readonly person = input.required<PersonCustomer>();
  /** The company became a private customer meanwhile. Its file is another one, so whoever shows the page asks anew. */
  public readonly turned = output();
  protected readonly busy = signal(false);
  /** Why the file did not come: seconds to wait, or `failed`. */
  protected readonly refused = signal<number | 'failed' | null>(null);
  /** The file came and is not everything: the dialog stays to say so. */
  protected readonly missing = signal<LeftOut | null>(null);
  private readonly mentions = viewChild(PersonMentions);
  /** Nobody confirms before the person and the entries are on the screen. */
  protected readonly ready = computed(() => {
    const mentions = this.mentions();
    return !!mentions && !mentions.loading() && mentions.shown() !== null && !mentions.turned();
  });
  protected readonly shown = computed(() => this.mentions()?.shown() ?? this.person());
  private readonly api = inject(PeopleApi);
  private readonly session = inject(AdminSession);
  private readonly document = inject(DOCUMENT);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    effect(() => {
      if (!this.open() || this.busy() || !this.mentions()?.turned()) return;
      untracked(() => {
        this.open.set(false);
        this.turned.emit();
      });
    });
  }
  protected name(customer: PersonCustomer): string {
    return personName({ mainPerson: customer.mainPerson });
  }
  protected async run(): Promise<void> {
    const customer = this.shown();
    const contact = customer.mainPerson;
    if (this.busy() || !this.ready() || !contact) return;
    const generation = this.session.generation();
    this.busy.set(true);
    this.refused.set(null);
    try {
      const data = await firstValueFrom(
        this.api.exportPerson(customer.id, contact.id, customer.version),
      );
      if (this.destroy.destroyed || generation !== this.session.generation()) return;
      saveExport(this.document, data, 'contact-person.json');
      const missing = leftOut(data);
      if (missing) {
        this.missing.set(missing);
        focusResult(this.host, this.destroy, '[data-safe] button');
      } else this.open.set(false);
    } catch (error: unknown) {
      if (this.destroy.destroyed || generation !== this.session.generation()) return;
      const failure = toApiError(error);
      if (failure.code === 'version_conflict') this.mentions()?.reload();
      else
        this.refused.set(
          failure.status === 429 ? (failure.retryAfter ?? EXPORT_RETRY_SECONDS) : 'failed',
        );
      focusResult(this.host, this.destroy, '[role="alert"], [role="status"]');
    } finally {
      this.busy.set(false);
    }
  }
  protected reset(): void {
    this.refused.set(null);
    this.missing.set(null);
  }
}
