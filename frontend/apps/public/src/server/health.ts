import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

export const HEALTH_PATH = '/healthz';

/**
 * The health check of the SSR server: it says that this process answers and depends on nothing else. A rendered page
 * would need the API, the API is reached through nginx, and nginx starts only after this server is healthy (issue 380).
 * Whether pages and the API work is checked after the start, through Caddy, by the deployment (`bin/deploy-host.sh`).
 */
export function healthCheck(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.path !== HEALTH_PATH || (req.method !== 'GET' && req.method !== 'HEAD')) {
      next();

      return;
    }

    res.setHeader('Cache-Control', 'no-store');
    res.type('text/plain').send('ok');
  };
}
