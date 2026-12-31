export const CONTACT_KINDS = ['email', 'phone', 'mobile', 'whatsapp'] as const;
// Fax is released for the public footer; existing inline contacts and previews keep their four kinds.
export type ContactKind = (typeof CONTACT_KINDS)[number] | 'fax';

/**
 * A public contact value as `GET /api/operator` delivers it in `contacts.<kind>` (R-95-05a): short chunks, each
 * reversed and Base64-encoded. A hurdle against pattern scrapers, not a secret: {@link decodeParts} reverses it.
 */
export interface MaskedContact {
  readonly kind: ContactKind;
  readonly parts: readonly string[];
}

function decodePart(part: string): string {
  const bytes = Uint8Array.from(atob(part), character => character.charCodeAt(0));

  // the characters of the decoded chunk, reversed (by character, so a multi-byte character stays whole)
  return Array.from(new TextDecoder().decode(bytes)).reverse().join('');
}

/** Decodes the `parts` of a masked contact value: Base64-decode every part, reverse its characters, join. */
export function decodeParts(parts: readonly string[]): string {
  return parts.map(decodePart).join('');
}

/** The inverse of {@link decodeParts}, in chunks of four characters as the backend masks: for made-up demo values. */
export function maskContact(kind: ContactKind, value: string): MaskedContact {
  const encode = (chunk: string): string =>
    btoa(String.fromCharCode(...new TextEncoder().encode(Array.from(chunk).reverse().join(''))));

  return { kind, parts: (value.match(/.{1,4}/gsu) ?? []).map(encode) };
}
