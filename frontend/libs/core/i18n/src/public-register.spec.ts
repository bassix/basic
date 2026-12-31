import fs from 'node:fs';
import { join } from 'node:path';

const dir = join(__dirname, '..');
const projectDir = join(dir, '..', '..', 'project', 'i18n');
const templateDir = join(dir, '..', '..', '..', '..', 'backend', 'templates', 'core');

// Unicode word boundaries avoid matching French "te" in "boîte" or Italian "ti" in "articoli".
function words(markers: string): RegExp {
  return new RegExp(`(?<!\\p{L})(?:${markers})(?!\\p{L})`, 'iu');
}

const informalMarkers = {
  // English has no distinct informal address markers.
  en: undefined,
  // Omit ambiguous words such as German "Lade" (drawer) and Polish "ci" (these).
  // The remaining markers still catch informal pronouns and unambiguous imperatives.
  de: words('du|dich|dir|dein(?:e|em|en|er|es)?|versuche|prüfe|wähle|beschreibe|speichere|warte'),
  fr: words('tu|te|ton|ta|tes|toi'),
  es: words(
    'tú|tus?|te|ti|contigo|vosotr[oa]s|contáctanos|escríbenos|tienes|puedes|podrás|inténtalo|reinténtalo',
  ),
  it: words(
    'tu|te|ti|tuo|tua|tuoi|tue|voi|vostro|vostra|vostri|vostre|' +
      'scrivici|contattaci|chiamaci|seguici|cerchi|risponderti|devi|puoi|potrai|hai|riprova',
  ),
  nl: words('je|jij|jouw|jou'),
  pl: words(
    'ty|cię|ciebie|tobie|tobą|twój|twoj(?:a|ą|e|ej|ego|emu)|twoi(?:m|mi|ch)?|masz|możesz|wybierzesz|napisz',
  ),
};

// These complete paths name controls whose conventional UI wording may use an imperative.
// Do not exempt a whole namespace (notably page.cta.text) or generic error/help keys.
const buttonKeys = new Set([
  // The not-found contact link is a control; the contact page's "write" heading is running text.
  'core.error.notFound.contact',
  // The style guide sample is a button label, not running text.
  'styleguide.blocks.sample.label',
  'core.legal.retry',
  'core.media.retry',
  'core.topics.retry',
  'core.topics.visit.customers',
  'core.comments.tryAgain',
  'mail.retry',
  'mail.campaignRecipients.retryCampaign',
  'mail.deliverability.retry',
]);

// Key -> false-positive marker only; other informal words at that key must still fail.
const allowedMarkers: Readonly<Record<string, RegExp>> = {
  // "Versuche" is the plural noun "attempts", not the informal imperative "versuche".
  'de.mail.rateLimit': /(?<!\p{L})Versuche(?!\p{L})/gu,
};

function texts(node: unknown, prefix = ''): [string, string][] {
  if (typeof node === 'string') return [[prefix, node]];
  if (typeof node !== 'object' || node === null) return [];

  return Object.entries(node).flatMap(([key, value]) =>
    texts(value, prefix ? `${prefix}.${key}` : key),
  );
}

function projectTexts(locale: string): [string, string][] {
  const directory = join(projectDir, locale);
  if (!fs.existsSync(directory)) return [];

  return fs
    .readdirSync(directory)
    .filter(file => file.endsWith('.json'))
    .flatMap(file => {
      const content = fs.readFileSync(join(directory, file), 'utf8').trim();
      return content ? texts(JSON.parse(content), file.slice(0, -5)) : [];
    });
}

function templateTexts(locale: string): [string, string][] {
  // These Twig files are the translation sources, including subjects, text alternatives,
  // include parameters (newsletter footer) and the no-JavaScript form's macro catalogue.
  const files = [
    'contact/_layout.html.twig',
    'contact/form.html.twig',
    'contact/notice.html.twig',
    `contact/texts.${locale}.html.twig`,
    `mail/_partials/footer.${locale}.twig`,
    ...[
      'contact/contact-confirmation',
      'newsletter/newsletter_confirm',
      'newsletter/newsletter',
    ].flatMap(occasion =>
      ['html', 'txt'].map(format => `mail/${occasion}.${locale}.${format}.twig`),
    ),
  ];
  return files.map(file => [
    file,
    fs.readFileSync(join(templateDir, file), 'utf8').replace(/\{#[\s\S]*?#\}/g, ''),
  ]);
}

function isButtonKey(key: string): boolean {
  // The final segment (including camelCase suffixes) identifies buttons, actions,
  // CTAs, submits and accessibility labels; explicit control paths are listed above.
  return (
    /(?:^|\.)(?:button|action|cta|submit|label)$/.test(key) ||
    /(?:Button|Action|Cta|CTA|Submit|Label)$/.test(key) ||
    buttonKeys.has(key)
  );
}

describe('public text register', () => {
  afterEach(() => jest.restoreAllMocks());

  it('accepts missing project catalogues', () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(false);
    expect(projectTexts('en')).toEqual([]);
  });

  it.each(['', '   ', '{}'])('accepts an empty project catalogue: %p', content => {
    jest.spyOn(fs, 'readFileSync').mockReturnValue(content);
    expect(projectTexts('en')).toEqual([]);
  });

  it.each([
    ['de', informalMarkers.de, 'Einladung, Lade, Gibbon', false],
    ['de', informalMarkers.de, 'Bitte prüfen Sie die Angaben.', false],
    ['de', informalMarkers.de, 'Bitte prüfe die Angaben.', true],
    ['de', informalMarkers.de, 'Wir antworten dir.', true],
    ['pl', informalMarkers.pl, 'Ci użytkownicy otrzymali wiadomości.', false],
    ['pl', informalMarkers.pl, 'Proszę sprawdzić wiadomości.', false],
    ['pl', informalMarkers.pl, 'Możesz sprawdzić wiadomości.', true],
    ['pl', informalMarkers.pl, 'Odpowiemy tobie.', true],
    ['pl', informalMarkers.pl, 'Napisz do nas', true],
    ['pl', informalMarkers.pl, 'Prosimy do nas napisać', false],
    ['it', informalMarkers.it, 'facciate', false],
    ['it', informalMarkers.it, 'vetrate', false],
    ['it', informalMarkers.it, 'fornite', false],
    ['it', informalMarkers.it, 'Scrivici', true],
    ['it', informalMarkers.it, 'Ci scriva', false],
    ['it', informalMarkers.it, 'Questo messaggio è per voi.', true],
    ['it', informalMarkers.it, 'vostro', true],
    ['it', informalMarkers.it, 'vostra', true],
    ['it', informalMarkers.it, 'vostri', true],
    ['it', informalMarkers.it, 'vostre', true],
  ])('checks %s marker %s against "%s" (informal: %s)', (_locale, marker, text, expected) => {
    expect(marker.test(text)).toBe(expected);
  });

  it.each([
    ['core.page.cta.action', true],
    ['core.contact.page.write', false],
    ['core.error.notFound.contact', true],
    ['styleguide.blocks.sample.label', true],
    ['core.page.cta.text', false],
    ['core.topics.retry', true],
    ['core.topics.visit.customers', true],
    ['core.comments.tryAgain', true],
    ['core.comments.loadError', false],
    ['core.contact.page.description', false],
  ])('classifies the control exemption for %s', (key, expected) => {
    expect(isButtonKey(key)).toBe(expected);
  });

  it.each(Object.entries(informalMarkers))(
    '%s visitor mail and no-JavaScript form address readers formally',
    (locale, marker) => {
      const hits = templateTexts(locale).filter(([, value]) => marker?.test(value) ?? false);
      expect(hits).toEqual([]);
    },
  );

  it.each(Object.entries(informalMarkers))('%s addresses readers formally', (locale, marker) => {
    const entries = ['core', 'mail']
      .flatMap(namespace =>
        texts(
          JSON.parse(fs.readFileSync(join(dir, locale, `${namespace}.json`), 'utf8')),
          namespace,
        ),
      )
      .concat(
        texts(
          JSON.parse(
            fs.readFileSync(join(dir, '../contexts/contact/i18n', locale, 'contact.json'), 'utf8'),
          ),
          'core.contact',
        ),
      )
      .concat(projectTexts(locale));

    const hits = entries.filter(([key, value]) => {
      if (isButtonKey(key)) return false;
      const allowed = allowedMarkers[`${locale}.${key}`];
      const text = allowed ? value.replace(allowed, '') : value;
      return marker?.test(text) ?? false;
    });

    expect(hits).toEqual([]);
  });
});
