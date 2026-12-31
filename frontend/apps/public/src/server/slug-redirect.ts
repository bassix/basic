import { isLocale } from '@basic/i18n';
import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

import { pageAddress, searchOf, sentPath } from './page-address';
import { redirectTo } from './redirect';
import { isTokenPage } from './token-page-headers';

/**
 * Answers a page under a second address with a 301 to its one address (issue 3036): with a slash or `index.html` at the
 * end, in another spelling, and under the address of another language (issue 409 for the legal pages, issue 423 for
 * all). The old English addresses `/de/legal-notice`, `/de/contact` and `/de/contact/thanks` lead to `/de/impressum`,
 * `/de/kontakt` and `/de/kontakt/danke`, before Angular renders anything, so a visitor without JavaScript, a bookmark
 * and a crawler get it too. The query string is kept. `redirectTo` decides whether a cache may keep the answer. Every
 * other path, an unknown one among them, goes on.
 */
export function slugRedirect(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !isLocale(req.path.split('/')[1])) {
      next();

      return;
    }

    const sent = sentPath(req, res);
    // the address of a token page is a secret: a slash at its end is no reason to send it once more
    const asked = sent === `${req.path}/` && isTokenPage(req.path) ? req.path : sent;
    const target = pageAddress(req.path);

    if (target === asked) {
      next();

      return;
    }

    redirectTo(req, res, 301, pageAddress(req.path, searchOf(req.originalUrl)));
  };
}
