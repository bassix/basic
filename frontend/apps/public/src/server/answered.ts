import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

/**
 * Ends the chain for a request that is already answered. The Angular dev server (`yarn start:public`) runs the
 * `bypass` of proxy.conf.mjs, which proxies API and media requests itself, and then still hands the request to this
 * app. Without this guard every proxied call rendered an Angular page for its own path (a full SSR render per API
 * request, which starved the server and ended aborted) and wrote headers a second time (ERR_HTTP_HEADERS_SENT).
 */
export function skipAnswered(): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction): void => {
    if (res.headersSent || res.writableEnded) return;

    next();
  };
}
