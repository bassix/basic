import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  type TemplateRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { CONTACT_KINDS, type ContactKind, OperatorApi } from '@basic/api';
import { TranslocoPipe } from '@jsverse/transloco';
import { catchError, of } from 'rxjs';

import { Icon } from '../icon/icon';

import { type PublicContactRow, contactRows } from './contact-rows';

/** The context of a build-out's list template; decoded values exist only after hydration. */
export interface PublicContactsContext {
  readonly $implicit: readonly PublicContactRow[];
}

/**
 * Public contact lists share deduplication and hydration (R-95-01/07, R-95-03/05a).
 * SSR and the first browser render contain no decoded values or contact links. A list template
 * preserves a caller's presentation; the default is the contact page's labelled list.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, Icon, TranslocoPipe],
  selector: 'bx-public-contacts',
  styleUrl: './public-contacts.scss',
  templateUrl: './public-contacts.html',
  host: { '[class.value-only]': 'valueOnly()' },
})
export class PublicContacts {
  /** Filter before merging, for a list that deliberately exposes only some public channels. */
  public readonly kinds = input<readonly ContactKind[]>(CONTACT_KINDS);
  /** Select one row after merging, for a legal table's individual value cell. */
  public readonly rowKind = input<ContactKind | null>(null);
  public readonly valueOnly = input(false);
  /** Server-confirmed merged legal row: reserve its inert icon before hydration. */
  public readonly whatsapp = input(false);
  public readonly listTemplate = input<TemplateRef<PublicContactsContext> | null>(null);
  /** All resolved rows, before rowKind selection; emitted only after hydration. */
  public readonly resolved = output<readonly PublicContactRow[]>();
  private readonly hydrated = signal(false);
  private readonly operator = toSignal(
    inject(OperatorApi)
      .get()
      .pipe(catchError(() => of(null))),
    { initialValue: null },
  );
  private readonly allRows = computed(() => {
    const operator = this.operator();
    if (!this.hydrated() || operator === null) return [];
    const contacts = Object.fromEntries(this.kinds().map(kind => [kind, operator.contacts[kind]]));
    return contactRows({ ...operator, contacts });
  });
  protected readonly rows = computed(() =>
    this.allRows().filter(row => this.rowKind() === null || row.kind === this.rowKind()),
  );

  constructor() {
    afterNextRender(() => this.hydrated.set(true));
    effect(() => {
      if (this.hydrated() && this.operator() !== null) this.resolved.emit(this.allRows());
    });
  }
}
