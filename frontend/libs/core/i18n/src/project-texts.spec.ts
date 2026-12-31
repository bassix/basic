import { DEFAULT_LOCALE, type Locale, SUPPORTED_LOCALES, defineLocales } from './locales';
import { type ProjectCatalogue, withProjectTexts } from './project-texts';

const CORE = { shell: { contact: 'Contact', menu: 'Menu' } };
const GERMAN = { shell: { contact: 'Schreiben Sie uns' }, workshop: { title: 'Werkstatt' } };

/** A project with these catalogues; the look-up of the bundle throws for every other language. */
const projectWith =
  (files: Partial<Record<Locale, Record<string, unknown>>>): ProjectCatalogue =>
  locale => {
    const catalogue = files[locale];

    if (catalogue === undefined) throw new Error(`No catalogue for ${locale}.`);

    return Promise.resolve({ default: catalogue });
  };

const read = (load: ProjectCatalogue, moduleCore?: () => Promise<Record<string, unknown>>) =>
  withProjectTexts('en', load, Promise.resolve(CORE), moduleCore);

describe('withProjectTexts', () => {
  const original = { locales: [...SUPPORTED_LOCALES], defaultLocale: DEFAULT_LOCALE };

  beforeAll(() => defineLocales({ locales: ['de', 'en'], defaultLocale: 'de' }));
  afterAll(() => defineLocales(original));

  it('lets the texts of the project win in their language and asks for no other', async () => {
    const load = jest.fn(projectWith({ de: GERMAN, en: { shell: { contact: 'Write to us' } } }));
    const moduleCore = jest.fn();

    expect(await read(load, moduleCore)).toEqual({
      shell: { contact: 'Write to us', menu: 'Menu' },
    });
    expect(load.mock.calls).toEqual([['en']]);
    expect(moduleCore).not.toHaveBeenCalled();
  });

  it('keeps a core text the project replaced in the default language only', async () => {
    expect(await read(projectWith({ de: GERMAN }))).toEqual({
      shell: { contact: 'Contact', menu: 'Menu' },
      workshop: { title: 'Werkstatt' },
    });
  });

  it('keeps the core text of a module that loads its texts later', async () => {
    const german = { contact: { page: { title: 'Ihr Anliegen', own: 'Eigener Text' } } };
    const later = () => Promise.resolve({ contact: { page: { title: 'Contact us' } } });

    expect(await read(projectWith({ de: german }), later)).toEqual({
      ...CORE,
      contact: { page: { title: 'Contact us', own: 'Eigener Text' } },
    });
  });

  it('shows the core texts of a project without any catalogue', async () => {
    expect(await read(projectWith({}))).toEqual(CORE);
  });

  it.each<Locale>(['en', 'de'])('fails when the catalogue %s cannot be loaded', async broken => {
    const missing = new TypeError('Failed to fetch dynamically imported module');
    const files = projectWith({ de: GERMAN });

    await expect(
      read(locale => (locale === broken ? Promise.reject(missing) : files(locale))),
    ).rejects.toBe(missing);
  });
});
