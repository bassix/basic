const PHONE = /\d(?:[\s()./-]?\d){5,}/;

// Angular's generated attribute names (_ngcontent-ng-c2323266181) hold long digit runs: the phone pattern is applied
// to the text and the attribute values, not to the tag and attribute names.
// Dates (the update date of a legal page, `2026-11-03T10:00:00+00:00`) are not phone numbers, and neither is the
// geometry of an inline icon (`viewBox="0 -960 960 960"`, path data), also in the footer's appearance menu (issue 249):
// those geometry attributes are left out; the text and every other attribute of an icon (`aria-label`, `<text>`) stay.
const GEOMETRY = new Set(['viewBox', 'd', 'points', 'transform']);

const readable = (markup: string): string =>
  [
    markup.replace(/<[^>]*>/g, ' '),
    ...Array.from(markup.matchAll(/\s([\w:-]+)="([^"]*)"/g), ([, name = '', value = '']) =>
      GEOMETRY.has(name) ? '' : value,
    ),
  ]
    .join('\n')
    .replace(/\d{4}-\d{2}-\d{2}(?:T[\d:.+Z-]*)?/g, ' ');

/** The values of the cached HTTP responses of the transfer state (its keys are hashes, hydration data holds none). */
function transferState(html: string): string {
  const state = JSON.parse(
    /<script id="ng-state"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '{}',
  ) as Record<string, unknown>;

  // The form token `{ ts0, ts, nonce, sig }` of the contact page (R-95-11) holds Unix timestamps and hex digests, which
  // would read as phone numbers; it never carries contact data, so only these four fields are left out of the scan.
  return JSON.stringify(
    Object.entries(state)
      .filter(([key]) => key !== '__nghData__')
      .map(([, value]) => value),
    (key, value: unknown) => (['ts0', 'ts', 'nonce', 'sig'].includes(key) ? undefined : value),
  );
}

/** Values that could leak in SSR: SVG geometry and form-token metadata are excluded. */
export function maskedParts(
  html: string,
): { name: string; email?: string; phone?: string; scheme?: string }[] {
  const footer = /<bx-public-footer[\s\S]*?<\/bx-public-footer>/.exec(html)?.[0] ?? '';
  const meta = (html.match(/<meta[^>]*>/g) ?? []).join('\n');
  return [
    ['footer', footer],
    ['transfer state', transferState(html)],
    ['meta', meta],
  ].map(([name = '', part = '']) => ({
    name,
    email: /[\w.+-]+@[\w-]+\.\w+/.exec(part)?.[0],
    phone: PHONE.exec(readable(part))?.[0],
    scheme: /mailto:|tel:|wa\.me/.exec(part)?.[0],
  }));
}
