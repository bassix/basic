import { NgTemplateOutlet } from '@angular/common';
import {
  type TemplateRef,
  ChangeDetectionStrategy,
  Component,
  booleanAttribute,
  computed,
  inject,
  input,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  CONTACT_KINDS,
  OperatorApi,
  PublicModuleState,
  type OperatorPublic,
  operatorName,
} from '@basic/api';
import {
  PublicContacts,
  PUBLIC_CONTACT_KINDS,
  type PublicContactRow,
  Icon,
  type IconName,
  injectLocale,
} from '@basic/components';
import { pageSegments } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';
import { catchError, of } from 'rxjs';

import { ContactNoscript } from '../contact-noscript/contact-noscript';
import { type FooterColumn } from '../footer-options';

/** The lines of the contact card in their order; an empty field has no line (R-21-26). */
interface Card {
  readonly name: string;
  readonly person: string;
  readonly street: string;
  readonly city: string;
  readonly suffix: string;
  readonly region: string;
  readonly website: string;
  readonly websiteText: string;
}

const join = (...parts: (string | null | undefined)[]): string =>
  parts
    .map(part => part?.trim() ?? '')
    .filter(part => part !== '')
    .join(' ');

function card(operator: OperatorPublic): Card {
  const website = operator.website?.trim() ?? '';

  return {
    name: operatorName(operator),
    person: join(operator.responsiblePerson) || join(operator.contactPerson),
    street: join(operator.address?.street, operator.address?.houseNumber),
    city: join(operator.address?.postalCode, operator.address?.city),
    suffix: join(operator.address?.addressSuffix),
    region: join(operator.address?.region),
    website,
    // the address without the scheme and a trailing slash: https://example.org/ reads example.org
    websiteText: website.replace(/^https:\/\//, '').replace(/\/$/, ''),
  };
}

/**
 * The operator block of the footer: the complete public contact card (R-21-26). Company (trade name, else legal name),
 * the responsible person (else the contact person), street and house number, postal code and city and the website are
 * plain text; `bx-public-contacts` decodes e-mail, phone, mobile and WhatsApp after hydration.
 * Empty fields have no line. The operator is read from `GET /api/operator` while the server renders and arrives in the
 * browser through the transfer cache, so the first browser render matches the server HTML and sends no second
 * request. When the operator cannot be loaded the block shows a neutral line instead. Without JavaScript a note says
 * why the contact values are missing.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.columns]': 'columns()',
    '[class.compact]': 'compact()',
    '[class.row]': 'row()',
    '[class.in-preview]': 'preview()',
    '[class.in-brand-row]': 'brandRow()',
    '[attr.data-link-style]': "muted() ? 'muted' : null",
    '[class.icon-labels]': "contactLabels() === 'icons'",
    '[attr.data-count]': 'count()',
  },
  imports: [NgTemplateOutlet, PublicContacts, ContactNoscript, Icon, TranslocoPipe],
  selector: 'bx-operator-block',
  styleUrls: ['./operator-block.scss', './operator-block-columns.scss'],
  templateUrl: './operator-block.html',
})
export class OperatorBlock {
  protected readonly contactActive = toSignal(inject(PublicModuleState).publicActive('contact'), {
    initialValue: false,
  });
  protected readonly contactKinds = PUBLIC_CONTACT_KINDS;
  /** The footer's address/contact columns, also used by its admin preview; the contact card stays unchanged. */
  public readonly columns = input(false, { transform: booleanAttribute });
  public readonly row = input(false, { transform: booleanAttribute });
  /** The preview of the admin area: its columns follow the width of the part it sits in, not the viewport. */
  public readonly preview = input(false, { transform: booleanAttribute });
  /** The footer shares its row with the brand (`brand: 'row'`): a narrow contact cell stacks label over value. */
  public readonly brandRow = input(false, { transform: booleanAttribute });
  /** The footer option `linkStyle: 'muted'`: smaller headings, contact links in the look of the legal links. */
  public readonly muted = input(false, { transform: booleanAttribute });
  public readonly contactLabels = input<'text' | 'icons'>('text');
  protected readonly contactIcons: Readonly<Record<string, IconName>> = {
    email: 'mail',
    phone: 'call',
    phoneMobile: 'call',
    mobile: 'smartphone',
    whatsapp: 'whatsapp',
    fax: 'fax',
  };
  /**
   * The leading glyph of a row in the icon presentation. A phone number that carries the trailing WhatsApp chat link
   * shows the phone glyph, so WhatsApp is drawn once per row (issue 1428).
   */
  protected iconFor(row: PublicContactRow): IconName {
    return row.label === 'whatsapp' && row.whatsappHref !== null
      ? 'call'
      : (this.contactIcons[row.label] ?? 'call');
  }

  public readonly compact = input(false, { transform: booleanAttribute });
  /** The column order of the footer (position by column, from 1); null keeps the default layout. */
  public readonly positions = input<Readonly<Partial<Record<FooterColumn, number>>> | null>(null);
  /** Columns of the footer that are not rendered (`operator`, `contact`). */
  public readonly hiddenColumns = input<readonly FooterColumn[]>([]);
  public readonly quick = input<TemplateRef<unknown> | null>(null);
  public readonly legal = input<TemplateRef<unknown> | null>(null);
  protected readonly ordered = computed(() => {
    const positions = this.positions();
    return positions === null
      ? (['operator', 'contact', 'quick', 'legal'] as const).filter(
          column => !this.hiddenColumns().includes(column),
        )
      : (Object.keys(positions) as FooterColumn[]).sort(
          (a, b) => (positions[a] ?? 0) - (positions[b] ?? 0),
        );
  });
  protected readonly count = computed(() =>
    this.positions() === null ? null : Object.keys(this.positions() ?? {}).length,
  );
  private readonly locale = injectLocale();
  protected readonly contact = computed(
    () =>
      ['', this.locale(), ...pageSegments('contact', this.locale())].join('/') + '#contact-form',
  );
  protected readonly country = computed(() => {
    const code = this.operator()?.address?.countryCode;

    return code && /^[A-Z]{2}$/.test(code)
      ? new Intl.DisplayNames([this.locale()], { type: 'region' }).of(code)
      : '';
  });
  // null while loading and when loading failed: both show the neutral line, which keeps the browser's first render
  // equal to a server render that failed
  private readonly operator = toSignal(
    inject(OperatorApi)
      .get()
      .pipe(catchError(() => of(null))),
    { initialValue: null },
  );
  protected readonly card = computed(() => {
    const operator = this.operator();

    return operator === null ? null : card(operator);
  });
  // the kinds the operator has made public, in the order e-mail, phone, mobile, WhatsApp
  protected readonly kinds = computed(() =>
    CONTACT_KINDS.filter(kind => this.operator()?.contacts[kind] !== undefined),
  );
}
