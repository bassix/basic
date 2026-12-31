const ORIGIN = 'https://entry.invalid';
const MAX_LENGTH = 2048;

/** Whether the router would open the sign-in page: the first segment decoded and without matrix parameters. */
function isLogin(pathname: string, signIn: string): boolean {
  try {
    const path = pathname
      .split('/')
      .map(part => decodeURIComponent(part.split(';')[0] ?? ''))
      .join('/');
    return path === `/${signIn}` || path.startsWith(`/${signIn}/`);
  } catch {
    return true;
  }
}

/**
 * The page to open after sign-in (R-32-13): only a path of this app, as the router writes it (`/contact/requests/42`,
 * relative to the base `/admin/`). Anything that could leave the app is dropped and the dashboard opens instead: an
 * absolute or protocol-relative address (`https://evil.example`, `//evil.example`, `/\evil.example`), control
 * characters, an overlong value, and the sign-in page itself in any spelling the router reads (a loop).
 */
export function safeReturnTo(value: unknown, base: string, signIn: string): string | null {
  if (typeof value !== 'string' || value.length > MAX_LENGTH || !/^\/(?![/\\])/.test(value)) {
    return null;
  }

  if (value.includes('\\') || [...value].some(char => char < ' ' || char === '\u007f')) {
    return null;
  }

  const entry = new URL(base, ORIGIN);
  const target = new URL(value.slice(1), entry);
  const login = new URL(signIn, entry);
  return target.origin === ORIGIN &&
    target.pathname.startsWith(entry.pathname) &&
    !isLogin(target.pathname, login.pathname.slice(1))
    ? value
    : null;
}
