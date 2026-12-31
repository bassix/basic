import { CONTACT_KINDS, type ContactKind, type OperatorPublic, decodeParts } from '@basic/api';

import { canonicalPhone, contactHref, contactText } from '../contact-link/contact-link';

/** Fax is additionally released in the footer; inline contacts keep the four standard kinds. */
export const PUBLIC_CONTACT_KINDS = [...CONTACT_KINDS, 'fax'] as const;

export interface PublicContactRow {
  readonly kind: ContactKind;
  readonly label: ContactKind | 'phoneMobile';
  readonly value: string;
  readonly href: string;
  readonly whatsappHref: string | null;
}

/** Only explicitly public contact fields enter this view; callers decode them after hydration only. */
export function contactRows(operator: OperatorPublic): readonly PublicContactRow[] {
  const country = operator.address?.countryCode ?? '';
  const values: Partial<Record<ContactKind, string>> = {};

  for (const kind of PUBLIC_CONTACT_KINDS) {
    const masked = operator.contacts[kind];

    try {
      const value = masked ? contactText(decodeParts(masked.parts)) : '';

      if (value !== '') {
        values[kind] = value;
      }
    } catch {
      // An invalid masked value is omitted, with no empty label.
    }
  }

  const same = (left: string | undefined, right: string | undefined): boolean => {
    const canonical = left ? canonicalPhone(left, country) : null;

    return (
      canonical !== null && right !== undefined && canonical === canonicalPhone(right, country)
    );
  };
  const whatsapp = values.whatsapp;
  const chat = whatsapp
    ? contactHref('whatsapp', canonicalPhone(whatsapp, country) ?? whatsapp)
    : null;
  const allEqual = same(values.phone, values.mobile) && same(values.mobile, whatsapp);
  const phoneMobile = same(values.phone, values.mobile);
  const rows: PublicContactRow[] = [];
  let attached = false;

  for (const kind of PUBLIC_CONTACT_KINDS) {
    const value = values[kind];

    if (
      !value ||
      (kind === 'phone' && allEqual) ||
      (kind === 'mobile' && phoneMobile && !allEqual)
    ) {
      continue;
    }

    if (kind === 'whatsapp' && attached) {
      continue;
    }

    const attach = (kind === 'phone' || kind === 'mobile') && same(value, whatsapp);
    const standaloneChat = kind === 'whatsapp' && !values.phone && !values.mobile;

    rows.push({
      kind,
      label: kind === 'phone' && phoneMobile ? 'phoneMobile' : kind,
      value,
      href: contactHref(
        standaloneChat ? 'whatsapp' : kind === 'whatsapp' ? 'phone' : kind,
        kind === 'email' ? value : (canonicalPhone(value, country) ?? value),
      ),
      whatsappHref: attach || (kind === 'whatsapp' && !standaloneChat) ? chat : null,
    });
    attached ||= attach;
  }

  return rows;
}
