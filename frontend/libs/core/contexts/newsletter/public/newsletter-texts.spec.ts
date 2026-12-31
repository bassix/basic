import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { SUPPORTED_LOCALES } from '@basic/i18n';

const dir = join(__dirname, '..', '..', '..', 'i18n');
const SOURCES = [__dirname, join(__dirname, '..', '..', '..', 'components', 'rate-limit-notice')];

function sources(path: string): string[] {
  return readdirSync(path, { withFileTypes: true }).flatMap(entry =>
    /\.(?:html|ts)$/.test(entry.name) && !entry.name.endsWith('.spec.ts')
      ? [readFileSync(join(path, entry.name), 'utf8')]
      : [],
  );
}

function lookup(catalogue: unknown, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      catalogue,
    );
}

/** Every text of the newsletter sign-up and of its token pages exists in all seven languages (R-30-17). */
describe('newsletter texts', () => {
  const keys = [
    ...new Set(
      [
        ...SOURCES.flatMap(sources),
        readFileSync(join(__dirname, '..', 'module.ts'), 'utf8'),
      ].flatMap(source =>
        [...source.matchAll(/'((?:newsletter|rateLimit)(?:\.[A-Za-z]+)+)'/g)].map(
          match => match[1] ?? '',
        ),
      ),
    ),
  ];
  const catalogue = (locale: string): unknown =>
    JSON.parse(readFileSync(join(dir, locale, 'core.json'), 'utf8'));

  it.each([
    [
      'de',
      [
        'Zurück zur Startseite',
        'Anmelden',
        'Anmeldung bestätigen',
        'Abmelden',
        'Einstellungen speichern',
        'Newsletter abbestellen',
      ],
    ],
    [
      'en',
      [
        'Back to the home page',
        'Subscribe',
        'Confirm sign-up',
        'Unsubscribe',
        'Save settings',
        'Unsubscribe from the newsletter',
      ],
    ],
    [
      'fr',
      [
        "Retour à l'accueil",
        "S'inscrire",
        "Confirmer l'inscription",
        'Se désinscrire',
        'Enregistrer les préférences',
        'Se désinscrire de la newsletter',
      ],
    ],
    [
      'es',
      [
        'Volver al inicio',
        'Suscribirse',
        'Confirmar suscripción',
        'Darse de baja',
        'Guardar las preferencias',
        'Darse de baja del boletín',
      ],
    ],
    [
      'it',
      [
        'Torna alla home page',
        'Iscriviti',
        "Conferma l'iscrizione",
        "Annulla l'iscrizione",
        'Salva le preferenze',
        'Annulla l’iscrizione alla newsletter',
      ],
    ],
    [
      'nl',
      [
        'Terug naar de startpagina',
        'Aanmelden',
        'Aanmelding bevestigen',
        'Afmelden',
        'Instellingen opslaan',
        'Uitschrijven voor de nieuwsbrief',
      ],
    ],
    [
      'pl',
      [
        'Wróć na stronę główną',
        'Zapisz się',
        'Potwierdź zapis',
        'Wypisz się',
        'Zapisz ustawienia',
        'Zrezygnuj z newslettera',
      ],
    ],
  ] as const)(
    '%s uses standard UI action labels rather than forced formal imperatives',
    (locale, expected) => {
      const actions = [
        'home',
        'signup.submit',
        'confirm.button',
        'unsubscribe.button',
        'preferences.save',
        'preferences.unsubscribe',
      ];
      expect(actions.map(key => lookup(catalogue(locale), `newsletter.${key}`))).toEqual(expected);
    },
  );

  it('finds the keys of the form and of both pages', () => {
    expect(keys).toEqual(
      expect.arrayContaining([
        'newsletter.section.title',
        'newsletter.section.text',
        'newsletter.signup.consent',
        'newsletter.signup.name',
        'newsletter.signup.nameHint',
        'newsletter.signup.error.name',
        'newsletter.signup.done.title',
        'newsletter.confirm.button',
        'newsletter.confirm.invalid',
        'newsletter.unsubscribe.done',
        'newsletter.preferences.name',
        'newsletter.error.failed',
        'rateLimit.title',
        'rateLimit.text',
      ]),
    );
  });

  it.each(SUPPORTED_LOCALES)('%s has every key as a non-empty text', locale => {
    for (const key of keys) {
      const text = lookup(catalogue(locale), key);

      expect({ key, filled: typeof text === 'string' && text.trim().length > 0 }).toEqual({
        key,
        filled: true,
      });
    }
  });

  it.each(SUPPORTED_LOCALES.filter(locale => locale !== 'en'))(
    '%s translates the texts instead of repeating the English ones',
    locale => {
      for (const key of keys) {
        expect({
          key,
          copy: lookup(catalogue(locale), key) === lookup(catalogue('en'), key),
        }).toEqual({ key, copy: false });
      }
    },
  );
});
