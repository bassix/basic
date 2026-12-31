import { type ContactKind } from '@basic/api';

export interface LegalContactPair {
  readonly kind: ContactKind;
  readonly whatsapp: boolean;
}

// Current and former plain labels from the seven starter legal templates.
const DEFAULT_MOBILE_LABELS = new Set([
  'Mobiltelefon',
  'Handy',
  'Mobile',
  'Telefon komórkowy',
  'Komórka',
  'Téléphone mobile',
  'Portable',
  'Móvil',
  'Mobiel',
  'Cellulare',
]);

/**
 * The server has finalized the rows; use the shared list for its merged marker and separate plain pairs.
 * Only plain default mobile labels change; operator wording and formatting survive.
 * A WhatsApp row with its own label, inline contacts and other disclosures retain their structure.
 */
export function legalContactPairs(
  body: HTMLElement,
  mobileLabel: string,
): ReadonlyMap<Element, LegalContactPair> {
  const pairs = new Map<Element, LegalContactPair>();
  for (const table of Array.from(body.querySelectorAll('table'))) {
    const mobile = table.querySelector('span.bx-contact[data-kind="mobile"]:not([data-parts])');
    const whatsapp = table.querySelector('span.bx-contact[data-kind="whatsapp"]:not([data-parts])');
    const mobileRow = mobile?.closest('tr');
    const whatsappRow = whatsapp?.closest('tr');
    const label = mobileRow?.firstElementChild;
    if (mobile?.getAttribute('data-whatsapp') === 'true') {
      pairs.set(mobile, { kind: 'mobile', whatsapp: true });
    }
    if (
      mobile &&
      isValueCell(mobile) &&
      label?.children.length === 0 &&
      DEFAULT_MOBILE_LABELS.has(label.textContent?.trim() ?? '')
    ) {
      label.textContent = mobileLabel;
    }
    if (!mobile || !whatsapp || !mobileRow || !whatsappRow) {
      continue;
    }
    const separateRows =
      mobileRow !== whatsappRow && mobileRow.parentElement === whatsappRow.parentElement;
    const standaloneValues = isValueCell(mobile) && isValueCell(whatsapp);
    const whatsappLabel = whatsappRow.firstElementChild;
    const plainWhatsappLabel =
      whatsappLabel?.children.length === 0 && whatsappLabel.textContent?.trim() === 'WhatsApp';
    if (!separateRows || !standaloneValues || !plainWhatsappLabel) continue;
    pairs.set(mobile, { kind: 'mobile', whatsapp: false });
    pairs.set(whatsapp, { kind: 'whatsapp', whatsapp: false });
  }
  return pairs;
}

function isValueCell(span: Element): boolean {
  const cell = span.parentElement;
  return (
    cell?.tagName === 'TD' &&
    cell.children.length === 1 &&
    cell.textContent?.trim() === '' &&
    cell.parentElement?.children.length === 2
  );
}
