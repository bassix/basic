import { safeReturnTo } from './return-to';

describe('safeReturnTo', () => {
  it('accepts a website path and excludes its localized sign-in segment', () => {
    expect(safeReturnTo('/pl/kontakt', '/', 'pl/konto/logowanie')).toBe('/pl/kontakt');
    expect(safeReturnTo('/pl/konto/logowanie?returnTo=/pl', '/', 'pl/konto/logowanie')).toBeNull();
    expect(safeReturnTo('/pl/konto/%6Cogowanie', '/', 'pl/konto/logowanie')).toBeNull();
  });
  it('keeps a path of the admin app with its query, also one that only starts like login', () => {
    expect(safeReturnTo('/logins', '/admin/', 'login')).toBe('/logins');
    expect(safeReturnTo('/contact-requests/42?status=new', '/admin/', 'login')).toBe(
      '/contact-requests/42?status=new',
    );
  });

  it.each([
    ['protocol-relative', '//evil.example'],
    ['protocol-relative with a path', '//evil.example/contact-requests'],
    ['backslash', '/\\evil.example'],
    ['backslash later', '/a\\..\\\\evil.example'],
    ['absolute', 'https://evil.example/'],
    ['scheme', 'javascript:alert(1)'],
    ['relative', 'contact-requests'],
    ['control character', '/\t/evil.example'],
    ['the sign-in page', '/login?returnTo=/users'],
    ['the sign-in page with matrix parameters', '/login;next=users'],
    ['the encoded sign-in page', '/%6Cogin'],
    ['a malformed escape', '/%E0%A4%A'],
    ['overlong', `/${'a'.repeat(2048)}`],
    ['missing', null],
    ['not a string', ['/users']],
  ])('drops a %s value', (_case, value) => {
    expect(safeReturnTo(value, '/admin/', 'login')).toBeNull();
  });
});
