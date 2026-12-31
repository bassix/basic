// Inspect the real production renderer's HTML without opening a socket or loading a browser.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { after, it, mock } from 'node:test';
import { URL } from 'node:url';
import { gzipSync } from 'node:zlib';

import { checkInlineProperties } from './layer-order.mjs';
import { siteLocales } from './site-locales.mjs';

const { defaultLocale: locale } = siteLocales(
  readFileSync(new URL('../libs/project/site.ts', import.meta.url), 'utf8'),
);
const projectRoutes = readFileSync(
  new URL('../libs/project/pages/routes.ts', import.meta.url),
  'utf8',
);
const starterHome = /path:\s*''[^}]*loadComponent:[^}]*@basic\/pages-default\/start['"]/s.test(
  projectRoutes,
);
// the plain starter answers the start address with the presentation page while STARTER_PRESENTATION is on
const presentationHome =
  /@basic\/pages-default\/starter-start['"]/.test(projectRoutes) &&
  /STARTER_PRESENTATION\s*=\s*true/.test(
    readFileSync(new URL('../libs/project/site.ts', import.meta.url), 'utf8'),
  );
const legalSlug = {
  en: 'legal-notice',
  de: 'impressum',
  pl: 'nota-prawna',
  fr: 'mentions-legales',
  es: 'aviso-legal',
  nl: 'juridische-informatie',
  it: 'note-legali',
}[locale];
const contactSlug = {
  en: 'contact',
  de: 'kontakt',
  pl: 'kontakt',
  fr: 'contact',
  es: 'contacto',
  nl: 'contact',
  it: 'contatti',
}[locale];
const table = '<table><tbody><tr><th>Operator</th><td>Public fixture</td></tr></tbody></table>';
const postPath = 'inline-properties-post';
const { Request, Response } = globalThis;
const previousApiBase = process.env.SSR_API_BASE_URL;
process.env.SSR_API_BASE_URL = 'http://api.invalid';

// Every fetch is answered in memory: no backend, credentials, DNS or listener is used by this guard.
mock.method(globalThis, 'fetch', async input => {
  const url = new URL(input instanceof Request ? input.url : input, 'http://localhost');
  const json = body => Response.json(body);
  if (url.pathname === '/api/site') return json({ siteName: 'CSS fixture', modules: ['contact'] });
  if (url.pathname.startsWith('/api/legal/'))
    return json({
      locale,
      slug: 'legal-notice',
      title: 'Legal CSS fixture',
      bodyHtml: table,
      updatedAt: '2026-12-01T00:00:00Z',
    });
  if (url.pathname === `/api/pages/${locale}/${postPath}`)
    return json({
      id: 'css-page',
      kind: 'page',
      name: 'CSS post',
      locale,
      path: postPath,
      href: `/${locale}/${postPath}`,
      listing: 'blog',
      alternates: [],
      breadcrumbs: [],
      children: [],
      items: [],
      total: 0,
      page: 1,
      pages: 1,
      content: {
        id: 'css-post',
        locale,
        title: 'CSS post',
        slug: postPath,
        excerpt: '',
        bodyHtml: table,
        kind: 'post',
        publishedAt: '2026-12-01T00:00:00Z',
        teaserMediaId: null,
        teaserMedia: null,
        categoryIds: [],
        alternates: [],
        seo: { title: '', description: '', noindex: false, nofollow: false },
        blocks: [],
      },
    });
  return new Response(null, { status: 404 });
});
after(() => {
  mock.restoreAll();
  if (previousApiBase === undefined) delete process.env.SSR_API_BASE_URL;
  else process.env.SSR_API_BASE_URL = previousApiBase;
});

const { AngularAppEngine } = await import('../dist/public/server/server.mjs');
const engine = new AngularAppEngine({ allowedHosts: ['localhost'] });

for (const [page, path, marker] of [
  [
    'start',
    '',
    presentationHome ? 'bx-starter-start-page' : starterHome ? 'bx-start-page' : 'bx-root',
  ],
  ['legal notice', legalSlug, 'Legal CSS fixture'],
  ['post', postPath, 'CSS post'],
  ['contact', contactSlug, 'bx-contact-form'],
]) {
  it(`registers every inline Tailwind read before use in built SSR HTML: ${page}`, async t => {
    const response = await engine.handle(new Request(`http://localhost/${locale}/${path}`));
    assert.equal(response?.status, 200, path);
    const html = await response.text();
    assert.ok(html.includes(marker), `${page}: expected rendered content, not an error shell`);
    if (page === 'legal notice' || page === 'post') assert.ok(html.includes('<th>Operator</th>'));
    const result = checkInlineProperties(html);
    assert.ok(result.reads > 0, `${page}: must exercise Tailwind reads`);
    t.diagnostic(
      `${page}: ${result.reads} inline reads, ${result.registered} inline registrations`,
    );
    const registry = /<style\b[^>]*\bid="bx-global-properties"[^>]*>[\s\S]*?<\/style>/.exec(
      html,
    )?.[0];
    assert.ok(registry, `${page}: complete head registry must survive the production build`);
    const without = html.replace(registry, '');
    t.diagnostic(
      `Head registry cost: ${Buffer.byteLength(registry)} bytes raw; ${gzipSync(html).length - gzipSync(without).length} bytes gzip in this HTML.`,
    );
  });
}
