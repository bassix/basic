import { requestedAdminLocale, resolveAdminLocale } from './admin-locale';

describe('resolveAdminLocale', () => {
  it('follows the browser languages on the first visit (de-DE gives German)', () => {
    expect(resolveAdminLocale(null, ['de-DE', 'en'])).toBe('de');
  });

  it('matches Italian browser preferences including the region subtag', () => {
    expect(resolveAdminLocale(null, ['it-IT', 'nl', 'fr'])).toBe('it');
  });

  it('falls back to English when no browser language is supported', () => {
    expect(resolveAdminLocale(undefined, ['sv', 'ja'])).toBe('en');
    expect(resolveAdminLocale(null, [])).toBe('en');
  });

  it('lets a remembered manual choice win over the browser', () => {
    expect(resolveAdminLocale('pl', ['de-DE'])).toBe('pl');
  });

  it('ignores a stored value that is not one of the seven', () => {
    expect(resolveAdminLocale('xx', ['fr-CA'])).toBe('fr');
  });
});

describe('requestedAdminLocale', () => {
  it.each(['login', 'forgot-password', '', 'settings', 'profile'])(
    'reads ?lang= of the website on the page /admin/%s',
    page => {
      expect(requestedAdminLocale({ search: '?lang=de' })).toBe('de');
      expect(requestedAdminLocale({ search: `?lang=fr&page=${page}` })).toBe('fr');
    },
  );

  it('finds the parameter between others', () => {
    expect(requestedAdminLocale({ search: '?returnTo=%2Fusers&lang=nl' })).toBe('nl');
  });

  it.each([
    '',
    '?lang=',
    '?lang=xx',
    '?lang=sv',
    '?lang=DE',
    '?lang=de-DE',
    '?lang=//evil.example',
  ])('ignores the address %s, so the remembered or the browser language applies', search => {
    expect(requestedAdminLocale({ search })).toBeNull();
  });
});
