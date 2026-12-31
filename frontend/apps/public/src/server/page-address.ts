import {
  ACCOUNT_REDIRECTS,
  accountDestination,
  isLocale,
  localizeSegments,
  localizedPages,
  migratedAccountPath,
  pagePaths,
  pageSegments,
} from '@basic/i18n';
import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

/** What an escape may stand for without a need: these characters mean the same with and without it (RFC 3986). */
const PLAIN = /[\w.~-]/;

/**
 * One spelling of a path: no empty segment, no slash at the end, no `.` and `..`, no needless escape and no
 * `index.html` behind a page. Everything else stays as it was sent.
 */
export function normalPath(path: string): string {
  const segments: string[] = [];

  for (const sent of path.split('/')) {
    const segment = sent.replace(/%[0-9a-f]{2}/gi, code => {
      const character = String.fromCharCode(Number.parseInt(code.slice(1), 16));

      return PLAIN.test(character) ? character : code;
    });

    if (segment === '..') segments.pop();
    else if (segment !== '' && segment !== '.') segments.push(segment);
  }

  while (segments.at(-1)?.toLowerCase() === 'index.html') segments.pop();

  return '/' + segments.join('/');
}

/**
 * Gives every handler after it the normal path of a request, so a rule about an address (token page, language, account,
 * asset) never has to know its other spellings (issue 3036). `sentPath` keeps the one the visitor used; `slugRedirect`
 * leads to the one address. Mount it before the first handler that judges a page address.
 */
export function normalAddress(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.locals['sentPath'] = req.path;
    req.url = normalPath(req.path) + searchOf(req.originalUrl);
    next();
  };
}

/** The path as the visitor sent it. */
export function sentPath(req: Request, res: Response): string {
  const sent: unknown = res.locals['sentPath'];

  return typeof sent === 'string' ? sent : req.path;
}

/**
 * The one address of a page (issue 3036), from a normal path: with the words of its language. Both redirects take it
 * from here, so a visitor who needs a language and another address gets both in one step. The result starts with the
 * language segment of `path`, so it cannot leave the site. The query string is kept.
 */
export function pageAddress(path: string, search = ''): string {
  const locale = path.split('/')[1];

  if (!isLocale(locale)) return path + search;

  const segments = (migratedAccountPath(path) ?? path).split('/').slice(2);
  const localized = localizeSegments(segments, locale);

  for (const [page, target] of Object.entries(ACCOUNT_REDIRECTS)) {
    if (localized.join('/') === pageSegments(page, locale).join('/')) {
      return accountDestination(target, locale);
    }
  }

  // only a whole page address moves; a longer path below one stays the not-found page it is
  const known = localizedPages().some(page => pagePaths(page).includes(localized.join('/')));

  return ['', locale, ...(known ? localized : segments)].join('/') + search;
}

/** The query string of a request as it was sent, with its question mark; empty without one. */
export function searchOf(originalUrl: string): string {
  const start = originalUrl.indexOf('?');

  return start === -1 ? '' : originalUrl.slice(start);
}
