import { DEFAULT_LOCALE, isLocale, migratedAccountPath, pagePaths } from '@basic/i18n';
import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

import { pageAddress, searchOf } from './page-address';

// `/<lang>/newsletter/{confirm,unsubscribe,preferences}/<token>` (R-30-13, R-30-15, R-30-16, R-30-17)
// with whatever stands behind it: the token is a part of the path
const TOKEN_PAGE = /^\/([^/]+)\/newsletter\/(?:confirm|unsubscribe|preferences)(?:\/.*)?$/;
const ACCOUNT_TOKEN_PATHS = new Set(
  ['account/confirm', 'account/reset', 'account/invite', 'account/confirm-email'].flatMap(
    pagePaths,
  ),
);

// the parameters in which our links carry a secret (AccountRoutes and the mails of the backend)
const TOKEN_NAMES: ReadonlySet<string> = new Set(['token']);

function isAccountTokenPage(path: string): boolean {
  const [, locale, ...parts] = (migratedAccountPath(path) ?? path).replace(/\/$/, '').split('/');
  const page = parts.join('/');

  return (
    isLocale(locale) && [...ACCOUNT_TOKEN_PATHS].some(known => `${page}/`.startsWith(`${known}/`))
  );
}

/** Expects a normal path (`normalAddress`). An escaped slash counts as one, as nginx sees it. */
export function isTokenPage(sent: string): boolean {
  const path = sent.replace(/%2f/gi, '/');
  const lang = TOKEN_PAGE.exec(path)?.[1];
  return (lang !== undefined && isLocale(lang)) || isAccountTokenPage(path);
}

/**
 * True when an address or its redirect can carry a secret: the address itself, the one it leads to or the one it gets
 * with a language is a token page, or a parameter has the name of a token. One rule for the headers of a page and for
 * every redirect, so an address needs no case of its own to be protected (issue 3036).
 */
export function isProtected(req: Pick<Request, 'path' | 'originalUrl'>, target = ''): boolean {
  const paths = [req.path, `/${DEFAULT_LOCALE}${req.path}`, target.split(/[?#]/, 1)[0] ?? ''];
  const names = [...new URLSearchParams(searchOf(req.originalUrl)).keys()];

  return (
    paths.some(path => isTokenPage(path) || isTokenPage(pageAddress(path))) ||
    names.some(name => TOKEN_NAMES.has(name.toLowerCase()))
  );
}

/** Never stored, never named to another site, never listed by a search engine. */
export function protect(res: Response): void {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex');
}

/**
 * The pages behind the links of newsletter mails carry a secret in their address. Every answer for them is `no-store`
 * (a shared cache never keeps another visitor's token page), `no-referrer` (the address never travels to another site
 * through a link or an image) and `noindex` (search engines never list it). The headers are set before Angular renders,
 * so the redirects to such a page, the 404 of an unknown language and the page itself all have them.
 */
export function tokenPageHeaders(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (isProtected(req)) protect(res);

    next();
  };
}
