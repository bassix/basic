import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ModuleState } from '@basic/api';
import { Alert, Button } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { PeopleApi, type PersonCustomer, type RelatedRecords } from '@basic/contexts/customers/api';
import { TranslocoPipe } from '@jsverse/transloco';

import { CustomerSearch } from '../customer-search';
import { areaOpen, openAreas } from '../record-areas';

interface RelatedLine {
  readonly kind: RelatedRecords['kind'];
  readonly commands: readonly string[];
  readonly query: Readonly<Record<string, string>>;
  readonly count: string;
  readonly view: string;
}
interface RelatedGroup {
  readonly address: string;
  readonly lines: readonly RelatedLine[];
}

const LISTS: Readonly<Record<RelatedRecords['kind'], string>> = {
  subscriber: '/newsletter/subscribers',
  enquiry: '/contact/requests',
  comment: '/comments',
  customer: '/customers',
};

/**
 * What else holds an e-mail address of a customer: the newsletter, contact requests, comments and other customers,
 * each linked by member ID. A line stands only while the viewer has the right
 * and the module of its area; when either changes the server is asked again. Without a line there is no section at
 * all, and the addresses are named only when there are several.
 */
@Component({
  selector: 'bx-person-related',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[style.display]': "groups().length || failed() ? null : 'none'" },
  imports: [Alert, Button, RouterLink, TranslocoPipe],
  template: `
    @if (failed()) {
      <bx-alert tone="error">{{ 'admin.people.related.loadFailed' | transloco }}</bx-alert>
      <bx-button variant="secondary" (click)="records.reload()">{{
        'admin.users.retry' | transloco
      }}</bx-button>
    } @else if (groups().length) {
      <section aria-labelledby="person-related-title">
        <h2 id="person-related-title">{{ 'admin.people.related.title' | transloco }}</h2>
        @for (group of groups(); track group.address) {
          @if (groups().length > 1) {
            <h3>{{ group.address }}</h3>
          }
          <ul class="entries">
            @for (line of group.lines; track line.kind) {
              <li>
                <a
                  class="entry"
                  [routerLink]="line.commands"
                  [queryParams]="line.query"
                  (click)="search(line, group.address)"
                >
                  @if (line.kind === 'subscriber') {
                    {{
                      'admin.people.related.subscriber'
                        | transloco
                          : { state: ('admin.newsletter.statusLabel.' + line.view | transloco) }
                    }}
                  } @else {
                    {{
                      'admin.people.related.' + (line.kind === 'customer' ? 'customers' : line.kind)
                        | transloco: { count: line.count }
                    }}
                  }
                </a>
              </li>
            }
          </ul>
        }
      </section>
    }
  `,
  styleUrl: './person-related.scss',
})
export class PersonRelated {
  private readonly api = inject(PeopleApi);
  private readonly session = inject(AdminSession);
  private readonly modules = inject(ModuleState);
  private readonly customers = inject(CustomerSearch);
  public readonly person = input.required<PersonCustomer>();
  /**
   * A customer in the trash is matched with nothing. A new revision may bring another address, so it is asked again,
   * like a changed set of areas.
   */
  private readonly asked = computed(
    () => {
      const person = this.person();
      return this.session.can('customers.read') &&
        this.modules.active('customers') &&
        !person.trashedAt
        ? {
            id: person.id,
            version: person.version,
            areas: openAreas(this.session, this.modules).join(),
            generation: this.session.generation(),
          }
        : undefined;
    },
    {
      equal: (a, b) =>
        a?.id === b?.id &&
        a?.version === b?.version &&
        a?.areas === b?.areas &&
        a?.generation === b?.generation,
    },
  );
  protected readonly records = rxResource({
    params: () => this.asked(),
    stream: ({ params }) => this.api.related(params.id),
  });
  protected readonly failed = computed(() => this.records.error() !== undefined);
  protected readonly groups = computed<readonly RelatedGroup[]>(() => {
    if (!this.records.hasValue() || this.asked() === undefined) return [];
    return this.records.value().flatMap(({ address, member, items }) => {
      const lines = items
        .filter(
          found => found.kind === 'customer' || areaOpen(found.kind, this.session, this.modules),
        )
        .map(found => this.line(found, member));
      return lines.length ? [{ address, lines }] : [];
    });
  });

  /** The list of customers keeps names and addresses out of the URL; it takes the search from here. */
  protected search(line: RelatedLine, address: string): void {
    if (line.kind === 'customer') this.customers.value.set(address);
  }
  private line(found: RelatedRecords, member: string): RelatedLine {
    return {
      kind: found.kind,
      commands: [LISTS[found.kind]],
      query:
        found.kind === 'customer'
          ? {}
          : {
              customer: this.person().id,
              member,
              ...(found.kind === 'enquiry' ? { status: found.view } : {}),
              ...(found.kind === 'comment' ? { view: found.view } : {}),
            },
      count: found.count > 99 ? '99+' : String(found.count),
      view: found.view,
    };
  }
}
