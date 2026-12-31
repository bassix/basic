import { isLocale, localizedPages, pagePaths } from '@basic/i18n';
import { type Request, type Response } from 'express';

import { isProtected, protect } from './token-page-headers';

/** The start page or an ordinary page of the slug table: public, with an address that depends on nothing else. */
function isOrdinaryPage(address: string): boolean {
  const [, locale, ...segments] = (address.split(/[?#]/, 1)[0] ?? '').split('/');
  const path = segments.join('/');

  return (
    isLocale(locale) &&
    (path === '' ||
      localizedPages().some(
        page => page.split('/')[0] !== 'account' && pagePaths(page).includes(path),
      ))
  );
}

/**
 * The only way the rendering server redirects (issue 3036). A redirect has no body, is stored by nobody and hands no
 * referrer on. A cache may keep it only when it has earned that: it is permanent, leads to an ordinary page and nothing
 * about it is protected. `Location` is the only place where a parameter or a token of the address stands.
 */
export function redirectTo(req: Request, res: Response, status: number, target: string): void {
  if (isProtected(req, target)) {
    protect(res);
  } else if (status === 301 && isOrdinaryPage(target)) {
    res.setHeader('Cache-Control', 'public, max-age=86400');
  } else {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
  }

  res.statusCode = status;
  res.setHeader('Location', target.replace(/[^\x21-\x7e]+/g, encodeURIComponent));
  res.end();
}
