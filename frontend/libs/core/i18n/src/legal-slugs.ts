// Localized addresses of the website's pages (issue 409 for the legal pages, issue 423 for every page). Pure data and
// functions without Angular, so the SSR server (the 301 of the old addresses), the routes, the links and the alternates
// share one table.
import { isLocale, KNOWN_LOCALES, SUPPORTED_LOCALES, type Locale } from './locales';

/** The legal pages of the starter, named by their slug in the API (`GET /api/legal/{locale}/{page}`). */
export const LEGAL_PAGES = ['legal-notice', 'privacy', 'terms'] as const;

export type LegalPageId = (typeof LEGAL_PAGES)[number];

/**
 * The path segment of a legal page in each language, after the language prefix (`/de/impressum`). The API keeps its own
 * slugs (the keys); only the address is localized. Every slug is unique over all pages and languages, so a slug names
 * its page whatever the language of the address.
 */
export const LEGAL_SLUGS: Readonly<Record<LegalPageId, Readonly<Record<Locale, string>>>> = {
  'legal-notice': {
    en: 'legal-notice',
    de: 'impressum',
    pl: 'nota-prawna',
    fr: 'mentions-legales',
    es: 'aviso-legal',
    nl: 'juridische-informatie',
    it: 'note-legali',
  },
  privacy: {
    en: 'privacy',
    de: 'datenschutz',
    pl: 'polityka-prywatnosci',
    fr: 'confidentialite',
    es: 'privacidad',
    nl: 'privacyverklaring',
    it: 'informativa-privacy',
  },
  terms: {
    en: 'terms',
    de: 'agb',
    pl: 'regulamin',
    fr: 'conditions-generales',
    es: 'condiciones',
    nl: 'algemene-voorwaarden',
    it: 'termini-e-condizioni',
  },
};

/** The legal page a path segment names, in any language; null for every other segment. */
export function legalPageOf(slug: string): LegalPageId | null {
  return LEGAL_PAGES.find(page => Object.values(LEGAL_SLUGS[page]).includes(slug)) ?? null;
}

/** The address of a page below the language prefix in each language: one or more lower-case ASCII segments. */
export type PageSlugs = Readonly<Record<Locale, string>>;

export const LEGACY_ACCOUNT_ROOTS: PageSlugs = {
  en: 'my-account',
  de: 'mein-konto',
  fr: 'mon-compte',
  es: 'mi-cuenta',
  it: 'mio-account',
  nl: 'mijn-account',
  pl: 'moje-konto',
};

const ACCOUNT_ROOTS: PageSlugs = {
  en: 'account',
  de: 'konto',
  fr: 'compte',
  es: 'cuenta',
  it: 'account',
  nl: 'account',
  pl: 'konto',
};

function accountTask(tasks: PageSlugs): PageSlugs {
  return Object.fromEntries(
    KNOWN_LOCALES.map(lang => [lang, ACCOUNT_ROOTS[lang] + '/' + tasks[lang]]),
  ) as PageSlugs;
}

/** Replace only an exact old root. Never parse or re-encode the rest of a mailed URL. */
export function migratedAccountPath(path: string): string | null {
  const [, lang, root] = path.split(/[/?#]/, 3);
  if (!isLocale(lang)) return null;
  // A foreign-language alias must still name a complete task for the slug redirect.
  const source = KNOWN_LOCALES.find(locale => LEGACY_ACCOUNT_ROOTS[locale] === root);
  if (!source || !root) return null;
  return '/' + lang + '/' + ACCOUNT_ROOTS[source] + path.slice(lang.length + root.length + 2);
}

export const CORE_PAGE_SLUGS: Readonly<Record<string, PageSlugs>> = {
  account: ACCOUNT_ROOTS,
  'account/sign-in': accountTask({
    en: 'sign-in',
    de: 'anmelden',
    fr: 'connexion',
    es: 'iniciar-sesion',
    it: 'accedi',
    nl: 'inloggen',
    pl: 'logowanie',
  }),
  'account/register': accountTask({
    en: 'register',
    de: 'registrieren',
    fr: 'inscription',
    es: 'registro',
    it: 'registrazione',
    nl: 'registreren',
    pl: 'rejestracja',
  }),
  'account/confirm': accountTask({
    en: 'confirm-address',
    de: 'adresse-bestaetigen',
    fr: 'confirmer-adresse',
    es: 'confirmar-direccion',
    it: 'conferma-indirizzo',
    nl: 'bevestig-adres',
    pl: 'potwierdz-adres',
  }),
  'account/forgot': accountTask({
    en: 'forgot-password',
    de: 'passwort-vergessen',
    fr: 'mot-de-passe-oublie',
    es: 'olvide-mi-contrasena',
    it: 'password-dimenticata',
    nl: 'wachtwoord-vergeten',
    pl: 'nie-pamietam-hasla',
  }),
  'account/reset': accountTask({
    en: 'reset-password',
    de: 'passwort-zuruecksetzen',
    fr: 'reinitialiser-mot-de-passe',
    es: 'restablecer-contrasena',
    it: 'reimposta-password',
    nl: 'wachtwoord-herstellen',
    pl: 'zresetuj-haslo',
  }),
  'account/invite': accountTask({
    en: 'invitation',
    de: 'einladung',
    fr: 'invitation',
    es: 'invitacion',
    it: 'invito',
    nl: 'uitnodiging',
    pl: 'zaproszenie',
  }),
  'account/profile': accountTask({
    en: 'profile',
    de: 'profil',
    pl: 'profil',
    fr: 'profil',
    es: 'perfil',
    nl: 'profiel',
    it: 'profilo',
  }),
  'account/security': accountTask({
    en: 'security',
    de: 'sicherheit',
    pl: 'bezpieczenstwo',
    fr: 'securite',
    es: 'seguridad',
    nl: 'beveiliging',
    it: 'sicurezza',
  }),
  'account/addresses': accountTask({
    en: 'addresses',
    de: 'adressen',
    pl: 'adresy',
    fr: 'adresses',
    es: 'direcciones',
    nl: 'adressen',
    it: 'indirizzi',
  }),
  'account/privacy': accountTask({
    en: 'privacy',
    de: 'datenschutz',
    pl: 'prywatnosc',
    fr: 'confidentialite',
    es: 'privacidad',
    nl: 'privacy',
    it: 'privacy',
  }),
  'account/details': accountTask({
    en: 'details',
    de: 'kontodaten',
    fr: 'informations',
    es: 'datos',
    it: 'dati',
    nl: 'gegevens',
    pl: 'dane',
  }),
  'account/email': accountTask({
    en: 'email',
    de: 'e-mail',
    fr: 'adresse-e-mail',
    es: 'correo',
    it: 'e-mail',
    nl: 'e-mail',
    pl: 'e-mail',
  }),
  'account/password': accountTask({
    en: 'password',
    de: 'passwort',
    fr: 'mot-de-passe',
    es: 'contrasena',
    it: 'password',
    nl: 'wachtwoord',
    pl: 'haslo',
  }),
  'account/confirm-email': accountTask({
    en: 'confirm-email',
    de: 'e-mail-bestaetigen',
    fr: 'confirmer-e-mail',
    es: 'confirmar-correo',
    it: 'conferma-e-mail',
    nl: 'bevestig-e-mail',
    pl: 'potwierdz-e-mail',
  }),
  'account/data': accountTask({
    en: 'your-data',
    de: 'ihre-daten',
    fr: 'vos-donnees',
    es: 'tus-datos',
    it: 'i-tuoi-dati',
    nl: 'uw-gegevens',
    pl: 'twoje-dane',
  }),
  'account/closed': accountTask({
    en: 'closed',
    de: 'geschlossen',
    fr: 'ferme',
    es: 'cerrada',
    it: 'chiuso',
    nl: 'gesloten',
    pl: 'zamkniete',
  }),
  contact: {
    en: 'contact',
    de: 'kontakt',
    pl: 'kontakt',
    fr: 'contact',
    es: 'contacto',
    nl: 'contact',
    it: 'contatti',
  },
  'contact/thanks': {
    en: 'contact/thanks',
    de: 'kontakt/danke',
    pl: 'kontakt/dziekujemy',
    fr: 'contact/merci',
    es: 'contacto/gracias',
    nl: 'contact/bedankt',
    it: 'contatti/grazie',
  },
};

const PAGE_PATH = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const pages = new Map<string, PageSlugs>([
  ...LEGAL_PAGES.map(page => [page, LEGAL_SLUGS[page]] as const),
  ...Object.entries(CORE_PAGE_SLUGS),
]);
const starterPages: ReadonlySet<string> = new Set(pages.keys());

/**
 * Adds the localized addresses of a build-out's own pages (`libs/project/pages/page-slugs.ts`, R-41-02), once at the
 * start of the app and of the SSR server. A slug always names one page, so these are refused: a page of the starter, a
 * page that is known with other addresses, a path that is not lower-case ASCII segments and a path of another page.
 *
 * The same addresses in a new object are accepted: the development server evaluates `page-slugs.ts` anew after a file
 * change, while this module stays loaded. A changed address looks the same as a second owner of the page, so it is
 * refused there as well, with a message that says what to do (issue 3072).
 */
export function definePageSlugs(table: Readonly<Record<string, PageSlugs>>): void {
  for (const [page, given] of Object.entries(table)) {
    // From here on only this copy counts: the languages of the site, checked below and unchanged afterwards.
    const slugs = Object.freeze(
      Object.fromEntries(SUPPORTED_LOCALES.map(locale => [locale, given[locale]])),
    ) as PageSlugs;

    if (starterPages.has(page)) {
      throw new Error(
        `"${page}" is a page of the starter and has its localized addresses already.`,
      );
    }

    const known = pages.get(page);

    if (known !== undefined) {
      const changed = SUPPORTED_LOCALES.find(locale => known[locale] !== slugs[locale]);

      if (changed !== undefined) {
        throw new Error(
          `The page "${page}" is registered with the address "${known[changed]}" (${changed}), now with ` +
            `"${slugs[changed]}". Two tables name this page, or its address was changed while the development ` +
            'server runs; a changed address takes effect after a restart of the server.',
        );
      }
    }

    for (const locale of SUPPORTED_LOCALES) {
      const path = slugs[locale];

      if (!PAGE_PATH.test(path)) {
        throw new Error(`The address "${path}" of "${page}" is not lower-case ASCII segments.`);
      }

      const [first] = path.split('/');
      if (first && Object.values(LEGACY_ACCOUNT_ROOTS).includes(first)) {
        throw new Error(`The address "${path}" of "${page}" is reserved for account redirects.`);
      }

      const owner = [...pages].find(
        ([other, known]) => other !== page && Object.values(known).includes(path),
      );

      if (owner !== undefined) {
        throw new Error(`The address "${path}" of "${page}" belongs to "${owner[0]}" already.`);
      }
    }

    pages.set(page, slugs);
  }
}

/** Every address of a page below the language prefix, each once (the routes and the SSR render modes list them). */
export function pagePaths(page: string): string[] {
  const slugs = pages.get(page);

  return slugs === undefined ? [] : [...new Set(Object.values(slugs))];
}

/** The ids of every page with localized addresses: legal pages, starter pages and the build-out's own. */
export function localizedPages(): string[] {
  return [...pages.keys()];
}

/** The path of a page below the language prefix in `locale`, as segments; the page id itself for an unknown page. */
export function pageSegments(page: string, locale: Locale): string[] {
  return (pages.get(page)?.[locale] ?? page).split('/');
}

/**
 * The path below the language prefix in `locale`: the longest leading segments that name a page (in any language)
 * become the address of that page in `locale`, everything after them and every other path stays as it is. The links of
 * the shell, the language switch, the hreflang alternates, the routes and the redirect of addresses in another language
 * all go through here.
 */
export function localizeSegments(segments: readonly string[], locale: Locale): string[] {
  let best: { page: PageSlugs; length: number } | null = null;

  for (const slugs of pages.values()) {
    for (const path of new Set(Object.values(slugs))) {
      const parts = path.split('/');

      if (
        parts.length <= segments.length &&
        parts.every((part, index) => segments[index] === part) &&
        (best === null || parts.length > best.length)
      ) {
        best = { page: slugs, length: parts.length };
      }
    }
  }

  return best === null
    ? [...segments]
    : [...best.page[locale].split('/'), ...segments.slice(best.length)];
}

export const ACCOUNT_REDIRECTS = {
  account: 'account/profile',
  'account/details': 'account/profile',
  'account/email': 'account/profile#email',
  'account/password': 'account/profile#password',
  'account/data': 'account/privacy',
};

export function accountDestination(target: string, locale: Locale): string {
  const [page, fragment] = target.split('#');
  return (
    '/' +
    locale +
    '/' +
    pageSegments(page ?? '', locale).join('/') +
    (fragment ? '#' + fragment : '')
  );
}
