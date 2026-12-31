import { type Locale, isKnownLocale } from '@basic/i18n';

interface MailCatalogue {
  readonly default: { readonly kindLabel: Readonly<Record<string, string>> };
}

const JSON_INDENT_SPACES = 2;

const MAIL_CATALOGUES: Record<Locale, () => Promise<MailCatalogue>> = {
  en: () => import('@basic/i18n/en/mail.json'),
  de: () => import('@basic/i18n/de/mail.json'),
  pl: () => import('@basic/i18n/pl/mail.json'),
  fr: () => import('@basic/i18n/fr/mail.json'),
  es: () => import('@basic/i18n/es/mail.json'),
  nl: () => import('@basic/i18n/nl/mail.json'),
  it: () => import('@basic/i18n/it/mail.json'),
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reuse the Outbox's display names in the account language, independently of the page language. */
export async function accountExport(data: unknown): Promise<string> {
  if (!isRecord(data) || !isKnownLocale(data['language']) || !Array.isArray(data['messages'])) {
    throw new Error('Invalid account export');
  }
  const { kindLabel } = (await MAIL_CATALOGUES[data['language']]()).default;
  const messages = data['messages'].map((message: unknown) => {
    if (!isRecord(message) || typeof message['kind'] !== 'string') {
      throw new Error('Invalid account message');
    }
    const kind = message['kind'];
    const label = Object.hasOwn(kindLabel, kind) ? kindLabel[kind] : kindLabel['other'];
    return { ...message, kind: label };
  });
  return (
    JSON.stringify(
      { ...data, messages },
      (_key: string, value: unknown): unknown =>
        isRecord(value)
          ? Object.fromEntries(
              Object.keys(value)
                .sort()
                .map(key => [key, value[key]]),
            )
          : value,
      JSON_INDENT_SPACES,
    ) + '\n'
  );
}
