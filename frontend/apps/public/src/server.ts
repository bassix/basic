import './app/i18n/define-locales';
import { join } from 'node:path';

import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import { definePageSlugs } from '@basic/i18n';
// Keep the Node entry independent of the project's lazy Angular route graph.
import { PROJECT_PAGE_SLUGS } from '@project/page-slugs';
import express from 'express';

import { mediaUpstream, serveNativeMedia } from '../../../tools/native-media.mjs';

import { accountRedirect } from './server/account-redirect';
import { skipAnswered } from './server/answered';
import { blogFeed } from './server/blog-feed';
import { frameOrigins, newNonce, withNonce } from './server/csp';
import { healthCheck } from './server/health';
import { isHtmlFile } from './server/html-file';
import { languageRedirect } from './server/language-redirect';
import { missingAsset } from './server/missing-asset';
import { missingBlog } from './server/missing-blog';
import { normalAddress } from './server/page-address';
import { redirectTo } from './server/redirect';
import { gracefulShutdown } from './server/shutdown';
import { slugRedirect } from './server/slug-redirect';
import { tokenPageHeaders } from './server/token-page-headers';
import { unrendered } from './server/unrendered';

// SSR server of the public app (skeleton: static files, account redirect, language redirect, Angular).
// Middleware order: answered requests end (dev proxy), health check, authorized media proxy,
// normal address (one spelling for every rule below), static files, the headers of the token pages, account redirect
// (before the language redirect, which would turn `/login` into `/de/login`), language redirect (a path without a
// language prefix never reaches Angular), slug redirect (a page in another spelling or under the address of another
// language, the old English addresses among them, answers 301), public Atom feeds, Angular, a page Angular could not
// render (503). Feeds use fresh anonymous API data, independently of Angular's HTML transfer cache.
// The build-out's page addresses join the slug table first, so the redirect knows them before the first request.
// Allowed hosts (SSRF protection of @angular/ssr): angular.json `security.allowedHosts` is empty, so the host names
// come from the environment variable NG_ALLOWED_HOSTS (comma-separated, key in .env.dist); other Host headers get 400.
const browserDistFolder = join(import.meta.dirname, '../browser');
// hashed file names of the Angular build (main-ABCD1234.js, chunk-B0llck-t.js: mixed case, - and _ occur)
const HASHED_FILE = /-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/;

definePageSlugs(PROJECT_PAGE_SLUGS);

// origins a build-out allows for third-party embeds (frame-src); none by default
const FRAME_ORIGINS = frameOrigins(process.env['CSP_FRAME_SRC']);

const app = express();
const angularApp = new AngularNodeAppEngine();

app.disable('x-powered-by');

app.use(skipAnswered());

app.use(healthCheck());

// Every direct SSR listener enforces the same media policy, including without a backend.
const mediaTarget = mediaUpstream(process.env);
app.use((req, res, next) => {
  if (!serveNativeMedia(req, res, mediaTarget)) next();
});

/**
 * Static files from /browser: one year for hashed files, everything else is revalidated. An `.html` file
 * (`index.csr.html`) is never served as a file: it would answer with 200 and without the nonce policy; pages come from
 * Angular only.
 */
const staticFiles = express.static(browserDistFolder, {
  maxAge: '1y',
  index: false,
  redirect: false,
  setHeaders: (res, path) => {
    if (!HASHED_FILE.test(path)) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
});
// from here on every handler judges the one spelling of an address
app.use(normalAddress());
app.use((req, res, next) => (isHtmlFile(req.path) ? next() : staticFiles(req, res, next)));

app.use(missingAsset());
// the pages behind mailed links: no-store, no-referrer, noindex, also for the redirects to them
app.use(tokenPageHeaders());
app.use(accountRedirect());
app.use(missingBlog());
app.use(languageRedirect());
app.use(slugRedirect());
app.use(blogFeed());

/**
 * All other requests are rendered by the Angular application. The markup depends on the appearance cookies (`bx_scheme`
 * and `bx_theme`): the `data-scheme` and `data-theme` attributes of `<html>` and the theme `<style>` block, so a
 * shared cache must not serve one visitor's page to another.
 */
app.use((req, res, next) => {
  res.vary('Cookie');
  // the answer carries a fresh nonce for the content security policy (R-95-33) and is never cached across visitors
  angularApp
    .handle(req)
    .then(response => (response ? withNonce(response, newNonce(), FRAME_ORIGINS) : response))
    .then(async response => {
      if (!response) {
        next();

        return;
      }

      // a moved page or a group that names its first page: through the same door as every other redirect
      const target = response.headers.get('Location');

      if (target === null) await writeResponseToNodeResponse(response, res);
      else redirectTo(req, res, response.status, target);
    })
    .catch((error: unknown) => {
      // generic answer without details; the log names only the error class, never the path or the query
      console.error('ssr render failed', {
        error: error instanceof Error ? error.name : 'unknown',
      });

      if (res.headersSent) {
        res.end();

        return;
      }

      res.status(500).type('text/plain').send('Internal Server Error');
    });
});

app.use(unrendered());

/**
 * Starts the server if this module is the entry point. Port: SSR_PORT (key in .env.dist, default 10240), then PORT.
 * HOST optionally binds the listener (for example 127.0.0.1), default all interfaces.
 */
if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = Number(process.env['SSR_PORT'] ?? process.env['PORT'] ?? 10240);
  const host = process.env['HOST'];
  const onListening = (error?: Error): void => {
    if (error) {
      throw error;
    }

    process.stdout.write(`SSR server listening on http://${host ?? 'localhost'}:${port}\n`);
  };

  const server = host ? app.listen(port, host, onListening) : app.listen(port, onListening);
  // In the production container this process is PID 1, where SIGTERM and SIGINT do nothing without a handler
  // (issue 866).
  const stop = gracefulShutdown(server, {
    exit: code => process.exit(code),
    log: message => process.stdout.write(`${message}\n`),
  });

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => stop(signal));
  }
}

/** Request handler used by the Angular CLI (dev server and build). */
export const reqHandler = createNodeRequestHandler(app);
