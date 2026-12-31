import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

/** The extensions of build assets; pages, the sitemap and the robots file have none of them (same list as nginx). */
const ASSET_EXTENSION =
  /\.(?:m?js|css|map|woff2?|ttf|otf|eot|png|jpe?g|gif|svg|webp|avif|ico|webmanifest)$/i;

/**
 * Answers a request for a build asset that the static handler did not find with 404 and `no-store`, never with the
 * language-prefix redirect or the page renderer. After a deploy a browser may still ask for a chunk of the previous
 * build; an outer proxy that caches regardless of headers must not keep a redirect in place of that script (issue
 * 1417).
 * Mount it right after the static handler.
 */
export function missingAsset(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !ASSET_EXTENSION.test(req.path)) {
      next();

      return;
    }

    res.setHeader('Cache-Control', 'no-store');
    res.status(404).end();
  };
}
