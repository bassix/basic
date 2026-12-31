import { UNAVAILABLE_RETRY_AFTER_SECONDS } from '@basic/api';
import { isLocale } from '@basic/i18n';
import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

/**
 * Answers a page Angular could not render. Its engine returns nothing when the navigation fails (a resolver or a lazy
 * part of the page rejects), and Express would then say "not found" for an address the site may well have (issue 2855).
 * Below a language the application decides itself what does not exist and renders its not-found page with 404; nothing
 * at all is a failure: 503 with `Retry-After` and `no-store`, as for an unavailable API (issue 1133). An address
 * without a language belongs to nobody here and stays a 404. Mount it after Angular.
 */
export function unrendered(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!isLocale(req.path.split('/')[1])) {
      next();

      return;
    }

    res.setHeader('Retry-After', String(UNAVAILABLE_RETRY_AFTER_SECONDS));
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).type('text/plain').send('Service Unavailable');
  };
}
