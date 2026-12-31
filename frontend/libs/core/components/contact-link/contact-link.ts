import {
  ChangeDetectionStrategy,
  Component,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { type ContactKind, OperatorApi, decodeParts } from '@basic/api';
import { TranslocoPipe } from '@jsverse/transloco';
import { catchError, of } from 'rxjs';

import { Icon } from '../icon/icon';

/** A number as dialled: `+` and the digits (a leading `00` counts as `+`), separators and spaces dropped. */
export function dialDigits(value: string): string {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, '');

  if (trimmed.startsWith('+')) {
    return `+${digits}`;
  }

  return trimmed.startsWith('00') ? `+${digits.slice(2)}` : digits;
}

/**
 * Conservative international identity, using the operator's configured country, never the UI locale.
 * Extensions and ambiguous values deliberately have no identity. Unsupported national formats stay separate.
 */
export function canonicalPhone(value: string, countryCode: string): string | null {
  const text = value.trim();

  if (!/^\+?[\d\s()./-]+$/.test(text)) {
    return null;
  }

  const callingCodes: Readonly<Record<string, string>> = {
    DE: '49',
    AT: '43',
    CH: '41',
    FR: '33',
    ES: '34',
    NL: '31',
    IT: '39',
    PL: '48',
    GB: '44',
    BE: '32',
    LU: '352',
    US: '1',
    CA: '1',
  };
  const country = countryCode.toUpperCase();
  const prefix = callingCodes[country];
  const trunkZero = ['DE', 'AT', 'CH', 'FR', 'NL', 'GB', 'BE', 'LU'].includes(country);
  const international = text.startsWith('+') || text.startsWith('00');
  // Only a trunk zero immediately after the configured calling code is optional, never a subscriber digit.
  const dialled =
    international && trunkZero && prefix !== undefined
      ? text.replace(new RegExp(`^(\\+|00)${prefix}[\\s./-]*\\(0\\)`), `$1${prefix}`)
      : text;
  let digits = dialDigits(dialled).replace(/^\+/, '');

  if (!international) {
    if (prefix === undefined) {
      return null;
    }

    digits = prefix + (trunkZero ? digits.replace(/^0/, '') : digits);
  }

  return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null;
}

/** The `href` of a decoded value: `mailto:`, `tel:` with E.164 digits, `https://wa.me/` with the digits only. */
export function contactHref(kind: ContactKind, value: string): string {
  switch (kind) {
    case 'email':
      return `mailto:${value.trim()}`;
    case 'whatsapp':
      return `https://wa.me/${dialDigits(value).replace('+', '')}`;
    default:
      return `tel:${dialDigits(value)}`;
  }
}

/** The text of a decoded value: as the operator wrote it, with runs of white space collapsed to one space. */
export function contactText(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/**
 * A public contact value of the operator as a link (R-95-03). It reads the masked value of its `kind` from
 * `GET /api/operator` (shared with the footer, through the transfer cache). The server HTML holds the empty element
 * with `data-kind`: no value, no link, no encoded part. After hydration, without any action of the visitor, the browser
 * decodes the value and shows it as a `mailto:`, `tel:` or `https://wa.me/` link with a complete `aria-label`; a
 * WhatsApp link carries the WhatsApp icon after the number. A kind the operator has not made public stays empty.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-kind]': 'kind()' },
  imports: [Icon, TranslocoPipe],
  selector: 'bx-contact-link',
  styleUrl: './contact-link.scss',
  templateUrl: './contact-link.html',
})
export class ContactLink {
  public readonly kind = input.required<ContactKind>();
  /** `plain` is for standalone contact ways with an icon on separate lines, never links in running text. */
  public readonly linkStyle = input<'default' | 'plain'>('default');

  // false on the server and in the browser's first (hydrating) render, so both match and hold no value
  private readonly hydrated = signal(false);
  private readonly operator = toSignal(
    inject(OperatorApi)
      .get()
      .pipe(catchError(() => of(null))),
    { initialValue: null },
  );

  protected readonly value = computed(() => {
    const masked = this.hydrated() ? this.operator()?.contacts[this.kind()] : undefined;

    try {
      return masked ? contactText(decodeParts(masked.parts)) : '';
    } catch {
      // a part that is not Base64 shows nothing rather than a broken link
      return '';
    }
  });
  protected readonly href = computed(() => contactHref(this.kind(), this.value()));

  constructor() {
    afterNextRender(() => this.hydrated.set(true));
  }
}
