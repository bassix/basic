import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ApiError, ModuleState } from '@basic/api';
import { Alert, Button, FormatDate, Skeleton } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  type PersonMentions as Entries,
  PeopleApi,
  type PersonCustomer,
  type PersonFreeText,
  type PersonMention,
} from '@basic/contexts/customers/api';
import { TranslocoPipe } from '@jsverse/transloco';
import { catchError, map, type Observable, of, switchMap, throwError } from 'rxjs';

import { customerWithPersons } from '../person-data';

/** A place without a text of its own is one of a module. */
const PLACES = ['address', 'contactDetail', 'person', 'company', 'registration'];

/** How often somebody may change the customer while the question is being read. */
const ATTEMPTS = 3;

interface Question {
  readonly customer: PersonCustomer;
  readonly entries: Entries | null;
}

/**
 * What a question about one contact person shows (issue 3060): the person, and before the removal where the company
 * names them, before the export every text that is not in the file. Both are of one version of the customer, and only
 * that one is confirmed. Kind, person and version always come from one reading: a company that has become a private
 * customer has no contact person any more, and the question ends (issue 3050). Without the right to change customers
 * or with Customers off nobody can list the texts, and the dialog says so.
 */
@Component({
  selector: 'bx-person-mentions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, Button, FormatDate, Skeleton, TranslocoPipe],
  templateUrl: './person-mentions.html',
  styleUrl: './person-mentions.scss',
})
export class PersonMentions {
  /** The company as the page shows it, with the person in question as its main person. */
  public readonly customer = input.required<PersonCustomer>();
  public readonly purpose = input.required<'export' | 'remove'>();
  private readonly api = inject(PeopleApi);
  private readonly session = inject(AdminSession);
  private readonly modules = inject(ModuleState);
  protected readonly listable = computed(
    () => this.session.can('customers.write') && this.modules.active('customers'),
  );
  /** The page is older than the server: the person is read again as well. */
  private stale = false;
  private readonly question = rxResource({
    params: () => ({ customer: this.customer(), listed: this.listable() }),
    stream: ({ params }) =>
      (this.stale ? this.newest(params.customer) : of(params.customer)).pipe(
        switchMap(customer => this.read(customer, params.listed, ATTEMPTS)),
      ),
  });
  public readonly loading = this.question.isLoading;
  /** The record on the screen, whose version is confirmed; null while there is none. */
  public readonly shown = computed(() =>
    this.question.hasValue() ? this.question.value().customer : null,
  );
  /** The company became a private customer: what the dialog says holds no more, so nobody can confirm it. */
  public readonly turned = computed(() => {
    const shown = this.shown();
    return shown !== null && shown.kind !== 'company';
  });
  /** Somebody changed the customer after the page was read: the question is a new one. */
  protected readonly changed = computed(() => {
    const shown = this.shown();
    return shown !== null && shown.version !== this.customer().version;
  });
  private readonly entries = computed(() =>
    this.question.hasValue() ? this.question.value().entries : null,
  );
  protected readonly unknown = computed(() => this.entries() === null);
  protected readonly failed = computed(() => this.question.error() !== undefined);
  protected readonly cleared = computed(
    () => this.entries()?.items.some(item => item.cleared) ?? false,
  );
  protected readonly listed = computed<readonly (PersonMention | PersonFreeText)[]>(() =>
    this.purpose() === 'export'
      ? (this.entries()?.free ?? [])
      : (this.entries()?.items.filter(item => !item.cleared) ?? []),
  );
  /** Entries that are neither in the file nor in the list, because they are older than the address of the person. */
  protected readonly older = computed(() =>
    this.purpose() === 'export' ? (this.entries()?.leftOut ?? null) : null,
  );
  /** Nothing is left that staff have to look at; false while nobody knows. */
  public readonly complete = computed(() => !this.unknown() && this.listed().length === 0);

  /** Reads the person and the entries again. */
  public reload(): void {
    this.stale = true;
    this.question.reload();
  }

  protected label(item: PersonMention | PersonFreeText): string {
    if (item.place === 'person' && item.id === this.customer().mainPerson?.id)
      return 'admin.people.contactPerson.function';
    const field = 'field' in item ? item.field : '';
    const place =
      item.place === 'address' && (field === 'recipient' || field === 'phone') ? field : item.place;
    return `admin.people.mention.${place === field || PLACES.includes(place) ? place : 'record'}`;
  }
  protected shared(item: PersonMention | PersonFreeText): boolean {
    return 'shared' in item && item.shared;
  }

  private read(customer: PersonCustomer, listed: boolean, attempts: number): Observable<Question> {
    if (!listed) return of({ customer, entries: null });
    return this.api.mentions(customer.id, customer.mainPerson?.id ?? '').pipe(
      // The entries are a help: without them the question still names one person of one version.
      catchError(() => of(null)),
      switchMap(entries => {
        if (entries === null || entries.version === customer.version)
          return of({ customer, entries });
        if (attempts === 0) return throwError(() => new ApiError(409));
        return this.newest(customer).pipe(
          switchMap(newest => this.read(newest, listed, attempts - 1)),
        );
      }),
    );
  }
  private newest(customer: PersonCustomer): Observable<PersonCustomer> {
    return customerWithPersons(this.api, customer.id).pipe(
      map(({ customer: newest, book }) => {
        const person = book.items.find(item => item.id === customer.mainPerson?.id);
        if (!person) throw new ApiError(404);
        return { ...newest, mainPerson: person };
      }),
    );
  }
}
