import { isLocale, resolveLocale } from '@basic/i18n';
import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

import { pageAddress, searchOf, sentPath } from './page-address';
import { redirectTo } from './redirect';

/** First path segments that are never language-prefixed pages (API and media are proxied before the SSR server). */
const RESERVED_PREFIXES: ReadonlySet<string> = new Set(['api', 'media', '_media']);

/** Documents of the backend without a language: another spelling leads to them, nothing else happens to them here. */
const BACKEND_DOCUMENTS: ReadonlySet<string> = new Set(['/sitemap.xml', '/robots.txt']);

/**
 * Redirects every page request without a supported language prefix to its address in the language of the visitor (`/`
 * and `/index.html` to `/de`, `/foo` to `/de/foo`, `/contact` to `/de/kontakt`), in one step. The language is the
 * remembered manual choice (cookie `bx_lang`), otherwise the best match of the
 * `Accept-Language` header among the site's languages, otherwise the default language. The target always starts with
 * the language segment, so it cannot leave the site (no open redirect).
 */
export function languageRedirect(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();

      return;
    }

    if (BACKEND_DOCUMENTS.has(req.path)) {
      if (sentPath(req, res) === req.path) next();
      else redirectTo(req, res, 301, req.path + searchOf(req.originalUrl));

      return;
    }

    const first = req.path.split('/')[1] ?? '';

    if (isLocale(first) || RESERVED_PREFIXES.has(first)) {
      next();

      return;
    }

    const locale = resolveLocale({
      cookie: req.headers.cookie,
      acceptLanguage: req.headers['accept-language'],
    });
    const target = pageAddress(
      `/${locale}${req.path === '/' ? '' : req.path}`,
      searchOf(req.originalUrl),
    );

    // the answer depends on request headers
    res.setHeader('Vary', 'Accept-Language, Cookie');
    redirectTo(req, res, 302, target);
  };
}
