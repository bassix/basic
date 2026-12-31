import { createHash } from 'node:crypto';

import { serverBlogFeed } from '@basic/contexts/blog/api';
import { isLocale, type Locale } from '@basic/i18n';
import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

import { BundledTranslationLoader } from '../app/i18n/translation-loader';

import { type AtomTexts, blogAtom } from './blog-atom';
import { redirectTo } from './redirect';

const FEED_PATH =
  /^\/([^/]+)\/([a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*)\/feed\.xml$/;
const CATEGORY_PATH = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const PUBLIC_CACHE = 'public, max-age=60, no-cache';

async function feedTexts(locale: Locale, publisher: string): Promise<AtomTexts> {
  const translation = await new BundledTranslationLoader().getTranslation(locale);
  const blog = translation['blog'] as { title: string; description: string };

  return { title: blog.title, description: blog.description, publisher };
}

/** A fresh public lookup precedes even a conditional response, so newly scheduled posts cannot be cached away. */
export function blogFeed(
  read: typeof serverBlogFeed = serverBlogFeed,
  texts: typeof feedTexts = feedTexts,
): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const match = req.method === 'GET' || req.method === 'HEAD' ? FEED_PATH.exec(req.path) : null;
    const locale = match?.[1];

    if (!isLocale(locale)) {
      next();

      return;
    }

    const question = req.originalUrl.indexOf('?');
    const params = new URLSearchParams(question < 0 ? '' : req.originalUrl.slice(question + 1));
    const category = params.get('category') ?? (match?.[2] === 'blog' ? undefined : match?.[2]);
    const fail = (status: number): void => {
      res.setHeader('Cache-Control', 'private, no-store');
      res
        .status(status)
        .type('text/plain')
        .send(status === 410 ? 'Gone' : status === 404 ? 'Not Found' : 'Service Unavailable');
    };

    if (
      params.getAll('category').length > 1 ||
      (category !== undefined && (category.length > 16384 || !CATEGORY_PATH.test(category)))
    ) {
      fail(404);

      return;
    }

    try {
      const result = await read(process.env['SSR_API_BASE_URL'], locale, category);

      if (result.status !== 200) {
        fail(result.status);

        return;
      }

      res.setHeader('Cache-Control', PUBLIC_CACHE);
      if ('atom' in result) {
        if (result.redirectPath !== undefined) {
          const target = result.redirectPath;
          const destination = target.length <= 16384 ? FEED_PATH.exec(target) : null;
          if (destination?.[1] !== locale || destination[0] !== target || target === req.path) {
            fail(503);
            return;
          }
          redirectTo(req, res, 301, target);
          return;
        }

        res.setHeader('ETag', `"${createHash('sha256').update(result.atom).digest('hex')}"`);
        res.type('application/atom+xml').send(result.atom);
        return;
      }
      if (result.feed.category?.redirectPath) {
        const target = new URL(result.feed.href);

        if (FEED_PATH.exec(target.pathname)?.[1] !== locale) {
          fail(503);
          return;
        }
        redirectTo(req, res, 301, `${target.pathname}${target.search}`);

        return;
      }

      const body = blogAtom(result.feed, await texts(locale, result.publisher));

      res.setHeader('ETag', `"${createHash('sha256').update(body).digest('hex')}"`);
      // Express handles HEAD and If-None-Match only after the fresh body and validator have been produced.
      res.type('application/atom+xml').send(body);
    } catch {
      fail(503);
    }
  };
}
