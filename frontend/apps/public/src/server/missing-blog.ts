import { serverBlogMissing } from '@basic/api';
import { resolveLocale } from '@basic/i18n';
import { type RequestHandler } from 'express';

/** A hidden shipped overview answers directly, before the general language redirect. */
export function missingBlog(read: typeof serverBlogMissing = serverBlogMissing): RequestHandler {
  return async (req, res, next): Promise<void> => {
    if ((req.method === 'GET' || req.method === 'HEAD') && /^\/blog\/?$/.test(req.path)) {
      const locale = resolveLocale({
        cookie: req.headers.cookie,
        acceptLanguage: req.headers['accept-language'],
      });
      if (await read(process.env['SSR_API_BASE_URL'], locale)) {
        res.setHeader('Vary', 'Accept-Language, Cookie');
        res.setHeader('Cache-Control', 'private, no-store');
        res.status(404).type('text/plain').send('Not Found');
        return;
      }
    }
    next();
  };
}
