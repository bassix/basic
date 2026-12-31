import { serverCustomersActive } from '@basic/api';
import {
  ACCOUNT_REDIRECTS,
  accountDestination,
  isLocale,
  migratedAccountPath,
  resolveLocale,
  pageSegments,
} from '@basic/i18n';
import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

import { administrationSignInAddress } from '../../../../libs/core/templates/public-shell/account-addresses';

import { pageAddress, searchOf } from './page-address';
import { redirectTo } from './redirect';

// `/login` and `/account`, with a first segment that must be a language and a trailing slash, both optional
const ACCOUNT_PATH = /^(?:\/([^/]+))?\/(login|account)\/?$/;

export function accountRedirect(customers = serverCustomersActive): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const [, lang, ...segments] = req.path.replace(/\/$/, '').split('/');
    if ((req.method === 'GET' || req.method === 'HEAD') && isLocale(lang)) {
      const migrated = migratedAccountPath(req.path);
      if (migrated !== null) {
        // one step, also when the old root belongs to another language
        redirectTo(req, res, 308, pageAddress(req.path, searchOf(req.originalUrl)));
        return;
      }
      for (const [page, target] of Object.entries(ACCOUNT_REDIRECTS)) {
        if (segments.join('/') === pageSegments(page, lang).join('/')) {
          redirectTo(req, res, 308, accountDestination(target, lang));
          return;
        }
      }
    }
    const match =
      req.method === 'GET' || req.method === 'HEAD' ? ACCOUNT_PATH.exec(req.path) : null;
    const prefix = match?.[1];

    if (match === null || (prefix !== undefined && !isLocale(prefix))) {
      next();

      return;
    }

    const locale = isLocale(prefix)
      ? prefix
      : resolveLocale({
          cookie: req.headers.cookie,
          acceptLanguage: req.headers['accept-language'],
        });

    // the answer depends on request headers
    res.setHeader('Vary', 'Accept-Language, Cookie');
    if (match[2] === 'account') {
      redirectTo(req, res, 302, accountDestination('account/profile', locale));
      return;
    }
    const active = await customers(process.env['SSR_API_BASE_URL']);
    redirectTo(
      req,
      res,
      302,
      active === false
        ? administrationSignInAddress(locale)
        : accountDestination('account/sign-in', locale),
    );
  };
}
