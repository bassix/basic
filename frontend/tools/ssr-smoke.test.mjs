// SSR smoke test (plan/10-foundation/12-frontend-init.md R-12-13): starts the built server (`yarn build` first) on a
// free port and checks the language redirect and the server-rendered markup. Run with `yarn ssr:smoke`.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer, request } from 'node:http';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { after, before, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { gzipSync } from 'node:zlib';

import { TOPICS, TOPIC_SLUGS } from '../libs/core/i18n/src/topic-slugs.ts';

import { readBrand, textFont } from './brand/build.mjs';
import { configuredLanguageOrder } from './language-order.mjs';
import { checkLayerOrder } from './layer-order.mjs';
import { LEGACY_ACCOUNT_ROOTS, pageSlug } from './page-slugs.mjs';
import { publicTranslation } from './public-translations.mjs';
import { waitForReady } from './server-start.mjs';
import { siteLocales } from './site-locales.mjs';

// The public languages and the default come from libs/project/site.ts, so a build-out that narrows them is tested
// for what it offers (issue 1122). The file is read as text: it is TypeScript with imports of the workspace.
const siteSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'libs', 'project', 'site.ts'),
  'utf8',
);
const { locales: LOCALES, defaultLocale: DEFAULT } = siteLocales(siteSource);
// the account entry of the header (SITE_HEADER.account); a build-out may turn it off (issue 1170)
const ACCOUNT_ENTRY = !/SITE_HEADER[^=]*=\s*\{[^}]*\baccount:\s*false/s.test(siteSource);
// Light only (#1162, #1225): a build-out pins the scheme with provideTheme(theme, { scheme: 'light' })
// (SITE_THEME_OPTIONS in shell.ts), which also removes the appearance menu; SITE_HEADER.appearance: false alone removes
// the menu but not the dark scheme. The
// starter has neither, so it keeps every dark-scheme and toggle assertion below.
// the pin is SITE_THEME_OPTIONS in shell.ts; a provideTheme call with the pin in the app config or project providers
// counts too
const appConfigSource = ['apps/public/src/app/app.config.ts', 'libs/project/blocks/index.ts']
  .map(file => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', file), 'utf8'))
  .join('\n');
const shellSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'libs', 'project', 'shell.ts'),
  'utf8',
);
// Pin Core footer markup only for the starter composition; build-outs may replace or rearrange its columns.
const STARTER_FOOTER = /SITE_FOOTER[^=]*=\s*DEFAULT_FOOTER_OPTIONS\s*;/.test(shellSource);
const SCHEME_PINNED =
  /SITE_THEME_OPTIONS[^=]*=\s*\{[^}]*\bscheme:\s*'light'/s.test(shellSource) ||
  /provideTheme\([^)]*\bscheme:\s*'light'/s.test(appConfigSource);
const APPEARANCE_MENU =
  !SCHEME_PINNED && !/SITE_HEADER[^=]*=\s*\{[^}]*\bappearance:\s*false/s.test(siteSource);
// the scheme a request for dark gets: dark in the starter, light on a pinned site
const DARK_REQUEST = SCHEME_PINNED ? 'light' : 'dark';
const SHIPPED = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];
// the other languages, in the order of the cases below (the starter: de, pl, es, fr, nl, it); a single-language site
// has none, and the cases that only need some language then use the default (issue 1128)
const OTHERS = ['en', 'de', 'pl', 'es', 'fr', 'nl', 'it'].filter(
  lang => LOCALES.includes(lang) && lang !== DEFAULT,
);
const other = index => (OTHERS.length ? OTHERS[index % OTHERS.length] : DEFAULT);
const server = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist/public/server/server.mjs');
// the body face of design/tokens.json: Jost, or the font a build-out declares in
// libs/project/brand/brand.json (issue 1021)
const frontend = join(dirname(fileURLToPath(import.meta.url)), '..');
const { family: mainFamily, url: mainFont } = textFont(
  JSON.parse(readFileSync(join(frontend, '..', 'design', 'tokens.json'), 'utf8')),
  readBrand(join(frontend, 'libs', 'project', 'brand')),
);
const START_TITLES = {
  en: 'Welcome to basic',
  de: 'Willkommen bei basic',
  pl: 'Witamy w basic',
  fr: 'Bienvenue sur basic',
  es: 'Bienvenido a basic',
  nl: 'Welkom bij basic',
  it: 'Benvenuto in basic',
};
const ITALIAN_LEGAL_SLUGS = {
  'legal-notice': 'note-legali',
  privacy: 'informativa-privacy',
  terms: 'termini-e-condizioni',
};
assert.ok(
  LOCALES.length > 0 && LOCALES.includes(DEFAULT),
  `site.ts must offer languages and a default among them: ${LOCALES} / ${DEFAULT}`,
);
// the fixture API names no newsletter module, so its page does not exist
const NEWSLETTER_PAGE = 404;
let child;
let childOutput = '';
let base;
let pageApi;
let contactActive = true;
let customersActive = false;
let sessionStatus = 401;
const apiRequests = [];
// A build-out with its own home page (a project code page) does not serve the starter start page; the
// assertions that pin its tile, titles and texts then skip, and the generic ones still assert (issue 1170).
// The home is the starter's when the project routes still load the core start page for the empty path; a
// build-out that replaces that route serves its own (#1234). Read from routes.ts, so a component selector
// of the project cannot confuse it.
const projectRoutes = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'libs', 'project', 'pages', 'routes.ts'),
  'utf8',
);
const starterHome = /path:\s*''[^}]*loadComponent:[^}]*@basic\/pages-default\/start['"]/s.test(
  projectRoutes,
);
// the plain starter answers the start address with its presentation page (STARTER_PRESENTATION in site.ts, #1998)
// while the site has no home of its own; the API still decides, so a failing API is a 503 as before
const presentation =
  /@basic\/pages-default\/starter-start['"]/.test(
    readFileSync(join(frontend, 'libs/project/pages/routes.ts'), 'utf8'),
  ) &&
  /STARTER_PRESENTATION\s*=\s*true/.test(
    readFileSync(join(frontend, 'libs/project/site.ts'), 'utf8'),
  );
if (presentation) {
  for (const lang of Object.keys(START_TITLES)) {
    START_TITLES[lang] = JSON.parse(
      readFileSync(join(frontend, 'libs/core/i18n', lang, 'core.json'), 'utf8'),
    ).starter.meta.title;
  }
}

async function freePort() {
  const probe = createServer();

  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');

  const { port } = probe.address();

  probe.close();
  await once(probe, 'close');

  return port;
}

const get = (path, headers = {}) =>
  fetch(new URL(path, `${base}/`), { redirect: 'manual', headers });

// fetch would tidy the path up, so the request goes out as it stands
const raw = (path, headers) =>
  new Promise((resolve, reject) => {
    const { hostname, port } = new URL(base);

    request({ hostname, port, path, headers }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () =>
        resolve({
          status: response.statusCode,
          headers: response.headers,
          body: Buffer.concat(chunks).toString(),
        }),
      );
    })
      .on('error', reject)
      .end();
  });

/** Starts the built server on a free port with extra environment; resolves with the process and its base URL. */
async function startSsr(env = {}) {
  const port = await freePort();
  const started = spawn(process.execPath, [server], {
    env: {
      ...process.env,
      SSR_PORT: String(port),
      NG_ALLOWED_HOSTS: 'localhost,127.0.0.1',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  await waitForReady(started, 'SSR server');

  return { process: started, base: `http://localhost:${port}` };
}

before(async () => {
  pageApi = createHttpServer((req, res) => {
    apiRequests.push(req.url);
    // The site settings are readable and designate no home Page (the starter state); other API requests fail. Unknown
    // managed routes are a positive API 404; an unavailable API must remain a 503.
    if (req.url?.startsWith('/api/site')) {
      const modules = contactActive ? ['contact'] : [];
      if (customersActive) modules.push('customers');
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ siteName: 'Starter', modules }));
      return;
    }
    if (req.url === '/api/me') {
      res.writeHead(sessionStatus).end();
      return;
    }
    if (req.url === '/api/operator') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          legalName: 'Core operator fixture',
          tradeName: null,
          address: {
            street: 'Core fixture street',
            houseNumber: '42',
            addressSuffix: null,
            postalCode: '12345',
            city: 'Fixture city',
            region: null,
            countryCode: 'DE',
          },
          website: 'https://core-operator.example.invalid/',
          contacts: {
            email: {
              kind: 'email',
              parts: [
                Buffer.from('fixture@example.invalid'.split('').reverse().join('')).toString(
                  'base64',
                ),
              ],
            },
          },
        }),
      );
      return;
    }
    const legal = /^\/api\/legal\/([a-z]{2})\/(legal-notice|privacy|terms)$/.exec(req.url ?? '');
    if (legal) {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          locale: legal[1],
          slug: legal[2],
          title: 'Independent legal content heading',
          bodyHtml: '<p>A synthetic legal page for metadata checks.</p>',
          updatedAt: '2026-11-01T00:00:00Z',
        }),
      );
      return;
    }
    // a page with a former address: the application answers with the redirect, not a handler before it
    if (req.url?.startsWith(`/api/pages/${DEFAULT}/moved-page?`)) {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          id: 'moved',
          kind: 'page',
          name: 'Moved',
          locale: DEFAULT,
          path: 'moved-page',
          href: `/${DEFAULT}/lazy-blocks`,
          redirectTo: `/${DEFAULT}/lazy-blocks`,
          alternates: [],
          breadcrumbs: [],
          children: [],
          items: [],
          total: 0,
          page: 1,
          pages: 1,
          content: null,
        }),
      );
      return;
    }
    if (req.url?.startsWith(`/api/pages/${DEFAULT}/lazy-blocks?`)) {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          id: 'lazy-blocks',
          kind: 'page',
          name: 'Lazy blocks',
          locale: DEFAULT,
          path: 'lazy-blocks',
          href: `/${DEFAULT}/lazy-blocks`,
          listing: 'blog',
          alternates: [],
          breadcrumbs: [],
          children: [],
          items: [],
          total: 0,
          page: 1,
          pages: 1,
          content: {
            id: 'lazy-content',
            locale: DEFAULT,
            title: 'Lazy blocks',
            slug: 'lazy-blocks',
            excerpt: '',
            bodyHtml: '',
            kind: 'page',
            publishedAt: null,
            teaserMediaId: null,
            teaserMedia: null,
            categoryIds: [],
            alternates: [],
            seo: { title: '', description: '', noindex: false, nofollow: false },
            blocks: [
              {
                id: 'demo',
                type: 'x-demo',
                fields: { heading: 'Lazy project block in SSR', cards: [] },
              },
              {
                id: 'text',
                type: 'text',
                fields: { body: { html: '<p>Eager block after lazy</p>' } },
              },
              {
                id: 'quote',
                type: 'quote',
                fields: { quote: 'Lazy core block in SSR', author: 'Fixture' },
              },
            ],
          },
        }),
      );
      return;
    }
    res
      .writeHead(
        req.url?.startsWith('/api/pages/') && !req.url.includes('pages-api-down') ? 404 : 503,
      )
      .end();
  });
  pageApi.listen(0, '127.0.0.1');
  await once(pageApi, 'listening');
  ({ process: child, base } = await startSsr({
    SSR_API_BASE_URL: `http://127.0.0.1:${pageApi.address().port}`,
  }));
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => {
      childOutput += chunk;
    });
  }
});

after(() => {
  child?.kill();
  pageApi?.close();
});

describe('content security policy (R-95-33)', () => {
  it('renders a newsletter link without its path token anywhere in the document', async () => {
    const token = ['newsletter', 'smoke', 'canary', '1938'].join('-');
    const response = await get(`/${DEFAULT}/newsletter/confirm/${token}`);
    const html = await response.text();

    assert.equal(response.status, 200);
    assert.ok(html.includes('bx-newsletter-token-page'));
    assert.ok(html.includes(`/${other(0)}/newsletter/confirm`));
    assert.ok(html.includes(`/${DEFAULT}/newsletter/confirm#main`));
    assert.ok(!html.includes(token));
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  });

  it('sends a fresh nonce per request, on every script and style of the page, and never caches it', async () => {
    const [first, second] = await Promise.all([get(`/${DEFAULT}`), get(`/${DEFAULT}`)]);
    const nonceOf = response =>
      /'nonce-([^']+)'/.exec(response.headers.get('content-security-policy') ?? '')?.[1];
    const [html1, html2] = [await first.text(), await second.text()];

    assert.ok(nonceOf(first) && nonceOf(second) && nonceOf(first) !== nonceOf(second));
    const scriptSrc = first.headers.get('content-security-policy').match(/script-src[^;]*/)[0];

    assert.doesNotMatch(scriptSrc, /unsafe-inline/);
    // the production build keeps strict-dynamic; only the dev server leaves it out
    assert.match(scriptSrc, /'strict-dynamic'/);
    assert.match(first.headers.get('cache-control'), /no-store/);
    assert.equal(html1.includes('__CSP_NONCE__'), false);
    assert.ok(html1.includes(`nonce="${nonceOf(first)}"`) && !html1.includes(nonceOf(second)));
    assert.ok(html2.includes(`nonce="${nonceOf(second)}"`));

    for (const tag of html1.match(/<(?:script|style)\b[^>]*>/g)) {
      if (!/type="application\/(?:json|ld\+json)"/.test(tag)) {
        assert.ok(tag.includes(`nonce="${nonceOf(first)}"`), `without nonce: ${tag.slice(0, 80)}`);
      }
    }
  });
});

describe('html files as static files', () => {
  it('never serves index.csr.html or another .html file, which would carry no nonce policy', async () => {
    for (const path of [
      '/index.csr.html',
      '/index.html',
      '/en/index.csr.html',
      '/index.csr%2Ehtml',
      '/index.csr.htm%6C',
      '/index.csr%252Ehtml',
      '/index.CSR.HTML',
    ]) {
      const response = await get(path);

      assert.notEqual(response.status, 200, path);
      assert.doesNotMatch(await response.text(), /__CSP_NONCE__/, path);
    }
  });
});

describe('language redirect', () => {
  // an Accept-Language header per language the site may offer; a language that is not offered falls back to the default
  const HEADERS = {
    de: 'de',
    pl: 'pl-PL,pl;q=0.9,en;q=0.5',
    nl: 'fr;q=0.4, nl;q=0.9',
    it: 'it-IT,it;q=0.9,en;q=0.5',
  };
  const notOffered = SHIPPED.find(lang => !LOCALES.includes(lang));

  for (const [header, target] of [
    ...Object.entries(HEADERS)
      .filter(([lang]) => LOCALES.includes(lang))
      .map(([lang, header]) => [header, `/${lang}`]),
    ...(notOffered ? [[notOffered, `/${DEFAULT}`]] : []),
    ['ja', `/${DEFAULT}`],
  ]) {
    it(`sends Accept-Language "${header}" to ${target}`, async () => {
      const response = await get('/', { 'accept-language': header });

      assert.equal(response.status, 302);
      assert.equal(response.headers.get('location'), target);
    });
  }

  it('sends a request without any header to the default language', async () => {
    assert.equal((await get('/')).headers.get('location'), `/${DEFAULT}`);
  });

  it('lets the remembered choice win over Accept-Language', {
    skip: OTHERS.length ? false : 'the site offers a single language',
  }, async () => {
    const remembered = LOCALES.includes('es') && DEFAULT !== 'es' ? 'es' : other(0);
    const response = await get('/', {
      'accept-language': LOCALES.find(lang => lang !== remembered),
      cookie: `bx_lang=${remembered}`,
    });

    assert.equal(response.headers.get('location'), `/${remembered}`);
  });

  // Issue 3036: every page has one address, and a visitor reaches it in one step.
  for (const lang of LOCALES) {
    it(`leads to the one address of a page in ${lang} in one step`, async t => {
      customersActive = true;
      t.after(() => {
        customersActive = false;
      });
      const address = page => `/${lang}/${pageSlug(page, lang)}`;
      const q = '?x=1';

      for (const [path, status, target, end] of [
        [`/${q}`, 302, `/${lang}${q}`, 200],
        [`/index.html${q}`, 302, `/${lang}${q}`, 200],
        [`/${lang}/${q}`, 301, `/${lang}${q}`, 200],
        [`/${lang}/index.html${q}`, 301, `/${lang}${q}`, 200],
        ...[
          ['contact', 200],
          ['contact/thanks', 200],
          ['legal-notice', 200],
          ['privacy', 200],
          // the fixture API leaves the terms switched off
          ['terms', 404],
        ].flatMap(([page, end]) => [
          [`/${page}${q}`, 302, address(page) + q, end],
          [`/${page}/index.html${q}`, 302, address(page) + q, end],
          [`${address(page)}/${q}`, 301, address(page) + q, end],
        ]),
        // the addresses that nginx hands on from a location of PHP, in every spelling
        ...['contact', 'contact/thanks'].flatMap(page =>
          [`//${page}`, `/${page}/`, `/./${page}`, `/${page.replace('c', '%63')}`].map(sent => [
            sent + q,
            302,
            address(page) + q,
            200,
          ]),
        ),
        [`/newsletter${q}`, 302, `/${lang}/newsletter${q}`, NEWSLETTER_PAGE],
        [`/${lang}/newsletter/${q}`, 301, `/${lang}/newsletter${q}`, NEWSLETTER_PAGE],
        // the customer area drops the parameters of its short addresses
        ['/login', 302, address('account/sign-in'), 200],
        ['/login/index.html', 302, address('account/sign-in'), 200],
        ['/account', 302, address('account/profile'), 200],
        [`/${lang}/no-such-page/`, 301, `/${lang}/no-such-page`, 404],
      ]) {
        const answer = await raw(path, { 'accept-language': lang });

        assert.equal(answer.status, status, path);
        assert.equal(answer.headers.location, target, path);
        assert.equal((await get(target)).status, end, `${path} leads to ${target}`);
      }
    });
  }

  for (const [page, slug] of Object.entries(LOCALES.includes('it') ? ITALIAN_LEGAL_SLUGS : {})) {
    it(`redirects the old Italian ${page} address to /it/${slug}`, async () => {
      const response = await get(`/it/${page}?utm=smoke`);

      assert.equal(response.status, 301);
      assert.equal(response.headers.get('location'), `/it/${slug}?utm=smoke`);
    });
  }
});

// Issue 3036: the pages behind mailed links in every spelling a request can have. The token is a query parameter in the
// customer area and a path segment for the newsletter; it belongs in `Location` only, never in a cache.
describe('addresses with a token', () => {
  const TOKEN = 'token-canary-3036';
  const escaped = path =>
    path.replace(
      /([a-z])([^/]*)$/,
      (_, first, rest) => `%${first.charCodeAt(0).toString(16)}${rest}`,
    );
  const pages = lang => [
    ...['confirm', 'reset', 'invite', 'confirm-email'].map(task => {
      const slug = pageSlug(`account/${task}`, lang);

      return {
        slug,
        old: slug.replace(/^[^/]+/, LEGACY_ACCOUNT_ROOTS[lang]),
        tail: '',
        query: `?token=${TOKEN}`,
      };
    }),
    ...['confirm', 'unsubscribe', 'preferences'].map(task => ({
      slug: `newsletter/${task}`,
      tail: `/${TOKEN}`,
      query: '',
    })),
  ];

  it('follows the same rule when the application redirects', async () => {
    const { status, headers, body } = await raw(`/${DEFAULT}/moved-page?token=${TOKEN}`, {});

    assert.equal(status, 301);
    assert.equal(headers.location, `/${DEFAULT}/lazy-blocks?token=${TOKEN}`);
    assert.equal(headers['cache-control'], 'private, no-store');
    assert.equal(headers['referrer-policy'], 'no-referrer');
    assert.equal(body, '');
  });

  for (const lang of LOCALES) {
    it(`keeps the token out of bodies, caches, referrers and logs in ${lang}`, async t => {
      customersActive = true;
      t.after(() => {
        customersActive = false;
      });
      const seen = childOutput.length;

      for (const { slug, old, tail, query } of pages(lang)) {
        const address = `/${lang}/${slug}${tail}`;
        const target = address + query;

        for (const [path, status] of [
          [address, 200],
          [`${address}/`, 200],
          [`${address}/index.html`, 301],
          [`${address}//index.html/`, 301],
          [address.replaceAll('/', '//'), 301],
          [`/${lang}/./${slug}${tail}`, 301],
          [`/${lang}/${escaped(slug)}${tail}`, 301],
          [`/${slug}${tail}`, 302],
          [`/${slug}${tail}/`, 302],
          [`/${slug}${tail}/index.html`, 302],
          [`/${escaped(slug)}${tail}`.replaceAll('/', '//'), 302],
          ...(old
            ? [
                [`/${lang}/${old}`, 308],
                [`/${lang}//${old}/index.html`, 308],
                [`/${old}`, 302],
                [`/${old}/index.html`, 302],
              ]
            : []),
        ]) {
          const {
            status: answered,
            headers,
            body,
          } = await raw(path + query, {
            'accept-language': lang,
          });
          const { location, ...others } = headers;

          assert.equal(answered, status, path);
          assert.equal(location, status === 200 ? undefined : target, path);
          assert.match(headers['cache-control'], /no-store/, path);
          assert.doesNotMatch(headers['cache-control'], /public|max-age/, path);
          assert.equal(headers['referrer-policy'], 'no-referrer', path);
          assert.equal(headers['x-robots-tag'], 'noindex', path);
          assert.ok(!JSON.stringify(others).includes(TOKEN), path);
          assert.ok(!body.includes(TOKEN), path);
          if (status !== 200) assert.equal(body, '', path);
        }
      }
      assert.ok(!childOutput.slice(seen).includes(TOKEN), 'the server logs no token');
    });
  }
});

// R-32-14: the account redirect runs before the language redirect, which would turn `/login` into `/de/login`.
describe('account addresses', () => {
  const signIn = {
    en: '/en/account/sign-in',
    de: '/de/konto/anmelden',
    pl: '/pl/konto/logowanie',
    fr: '/fr/compte/connexion',
    es: '/es/cuenta/iniciar-sesion',
    nl: '/nl/account/inloggen',
    it: '/it/account/accedi',
  };
  const profile = {
    en: '/en/account/profile',
    de: '/de/konto/profil',
    pl: '/pl/konto/profil',
    fr: '/fr/compte/profil',
    es: '/es/cuenta/perfil',
    nl: '/nl/account/profiel',
    it: '/it/account/profilo',
  };
  for (const [path, headers, target] of [
    ['/login', { 'accept-language': other(0) }, signIn[other(0)]],
    ['/login/', { 'accept-language': other(1) }, signIn[other(1)]],
    ['/login', { 'accept-language': other(0), cookie: `bx_lang=${other(2)}` }, signIn[other(2)]],
    [`/${other(3)}/login`, {}, signIn[other(3)]],
    [`/${other(4)}/login/`, {}, signIn[other(4)]],
    [`/${other(5)}/login/`, {}, signIn[other(5)]],
    ['/account', {}, profile[DEFAULT]],
    ['/account/', {}, profile[DEFAULT]],
    [`/${other(0)}/account`, {}, profile[other(0)]],
    [`/${other(0)}/account/`, {}, profile[other(0)]],
  ]) {
    it(`sends ${path} with ${JSON.stringify(headers)} to ${target}`, async t => {
      customersActive = true;
      t.after(() => {
        customersActive = false;
      });
      const response = await get(path, headers);

      const localizedRoot = /^\/(en|it|nl)\/account\/?$/.test(path);
      assert.equal(response.status, localizedRoot ? 308 : 302);
      assert.equal(response.headers.get('location'), target);
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
    });
  }

  it('redirects straight to staff sign-in without Customers', async () => {
    const response = await get(`/${other(1)}/login`);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), `/admin/login?lang=${other(1)}`);
  });

  it('keeps staff sign-in in the HTML without Customers', async () => {
    const html = await (await get(`/${other(1)}`)).text();

    if (ACCOUNT_ENTRY) {
      assert.match(
        html,
        new RegExp(
          `<bx-account-entry[^>]*>\\s*(?:<!--(?:(?!-->)[\\s\\S])*-->\\s*)*<a[^>]*href="/admin/login\\?lang=${other(1)}"`,
        ),
      );
    } else {
      assert.doesNotMatch(html, /<bx-account-entry/);
    }
    if (starterHome) {
      // the sign-in tile (or the sign-in action of the presentation) belongs to the starter start page
      assert.match(
        html,
        new RegExp(
          presentation
            ? `<a\\b[^>]*class="action[^"]*"[^>]*href="/admin/login\\?lang=${other(1)}"|<a\\b[^>]*href="/admin/login\\?lang=${other(1)}"[^>]*class="action`
            : `<bx-tile\\b.*?href="/admin/login\\?lang=${other(1)}"`,
          's',
        ),
      );
    }
    assert.doesNotMatch(html, /href="\/admin\/profile/);
    assert.doesNotMatch(html, /href="\/[a-z]{2}\/login"/);
    for (const link of html.matchAll(/href="(\/admin\/login[^"]*)"/g)) {
      assert.equal(link[1], `/admin/login?lang=${other(1)}`);
    }
  });
});

// #2609: the server draws the diagrams, so they and their text are there before any script runs. That has a price in
// the transferred page, and this is its limit. The picture files come later.
describe('pictures of the starter presentation', { skip: !presentation }, () => {
  const LIMIT = 12_000;
  const DIAGRAM = /<bx-starter-diagram\b.*?<\/bx-starter-diagram>/gs;

  /** The size on the way, optionally without the diagrams and what Angular stores to hydrate them. */
  const transferred = (html, diagrams) => {
    const ids = new Set(
      Array.from(html.matchAll(/<bx-starter-diagram\b[^>]*\bngh="(\d+)"/g), ([, id]) => Number(id)),
    );
    const page = html.replace(
      /(<script\b[^>]*\bid="ng-state"[^>]*>)(.*?)(<\/script>)/s,
      (_, open, json, close) => {
        const state = JSON.parse(json);
        const views = state.__nghData__ ?? [];
        state.__nghData__ = views.map((view, id) => (diagrams || !ids.has(id) ? view : {}));
        return open + JSON.stringify(state) + close;
      },
    );
    return gzipSync(diagrams ? page : page.replace(DIAGRAM, '')).length;
  };

  for (const [name, path] of [
    ['start', ''],
    ...TOPICS.map(id => [id, `/${TOPIC_SLUGS[id][DEFAULT]}`]),
  ]) {
    it(`${name}: the diagram is in the HTML and adds at most ${LIMIT / 1000} kB to it`, async t => {
      const response = await get(`/${DEFAULT}${path}`);
      const html = await response.text();

      assert.equal(response.status, 200);
      assert.equal(html.match(DIAGRAM)?.length, 1);
      assert.match(html.match(DIAGRAM)[0], /<svg\b.*?<text\b.*?<details\b.*?<li\b/s);

      const whole = transferred(html, true);
      const added = whole - transferred(html, false);
      t.diagnostic(`${name}: ${added} of ${whole} bytes`);
      assert.ok(added > 0 && added <= LIMIT, `the diagram adds ${added} bytes`);
    });
  }

  it('leaves the illustrations to the browser until the visitor comes near them', async () => {
    const html = await (await get(`/${DEFAULT}`)).text();
    const images = html.match(/<img\b[^>]*\/assets\/starter\/[^>]*>/g) ?? [];

    assert.equal(images.length, 3);
    for (const image of images) assert.match(image, /\bloading="lazy"/);
    assert.doesNotMatch(html, /<link\b[^>]*rel="preload"[^>]*\/assets\/starter\//);
  });
});

describe('health check', () => {
  it('answers without a page and while the API is not reachable', async () => {
    const response = await get('healthz');

    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'ok');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });
});

// The theme contract on the server (#361) and the health of the server while the API is slow (#380, plan 5.7): a stub
// API answers `/api/site` with a stored theme after a chosen delay; every other API request fails at once.
describe('stored theme from a slow or a fast API', () => {
  const SITE = {
    siteName: 'Acme',
    defaultLocale: DEFAULT,
    locales: LOCALES,
    theme: { seeds: { primary: '#9d174d', secondary: null, tertiary: null }, fontPreset: 'serif' },
    legal: { templateNotice: true, terms: false },
    account: { headerLink: true },
  };
  const API_DELAY_MS = 10_000;
  // the start address waits for the site settings (4 s), then the layout for the navigation (4 s): a
  // bounded 503, not a hang
  const PAGE_BUDGET_MS = 9_000;
  const FONT_RULE =
    /<style[^>]*id="bx-theme"[^>]*>[^<]*html\[data-theme\]\{--bx-font-heading:([^,;]+)/;
  const primaryOf = html =>
    /id="bx-theme"[^>]*>html\[data-theme="basic"\]\[data-scheme="light"\]\{color-scheme:light;--bx-primary:(#[0-9a-f]{6})/.exec(
      html,
    )?.[1];
  let delay = 0;
  let api;
  let ssr;

  const timed = async (path, at = ssr.base) => {
    const start = performance.now();
    const response = await fetch(new URL(path, `${at}/`), { redirect: 'manual' });
    const text = await response.text();

    return { response, text, ms: performance.now() - start };
  };

  before(async () => {
    api = createHttpServer((req, res) => {
      const navigation = req.url?.startsWith('/api/navigation');
      if (!navigation && !req.url?.startsWith('/api/site')) {
        res.writeHead(503).end();
        return;
      }
      const answer = () =>
        res
          .writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify(navigation ? { initialized: true, items: [] } : SITE));

      if (delay > 0) sleep(delay).then(answer);
      else answer();
    });
    api.listen(0, '127.0.0.1');
    await once(api, 'listening');
    ssr = await startSsr({ SSR_API_BASE_URL: `http://127.0.0.1:${api.address().port}` });
  });

  after(() => {
    ssr?.process.kill();
    api?.closeAllConnections();
    api?.close();
  });

  it('renders the saved typeface and colour seed into the first HTML', async () => {
    delay = 0;
    const { response, text } = await timed(`/${DEFAULT}`);
    const plain = await (await get(`/${DEFAULT}`)).text();

    assert.equal(response.status, 200);
    assert.equal(FONT_RULE.exec(text)?.[1], 'Georgia');
    assert.ok(primaryOf(text), 'the site theme rule of the light scheme');
    assert.notEqual(primaryOf(text), primaryOf(plain), 'the seed recolours the primary role');
    assert.equal(FONT_RULE.exec(plain), null, 'without the API the fonts of tokens.css apply');
  });

  it(`stays healthy and answers 503 within ${PAGE_BUDGET_MS} ms while /api/site takes ${API_DELAY_MS / 1000} s`, async t => {
    delay = API_DELAY_MS;
    const started = performance.now();
    const page = timed(`/${DEFAULT}`);

    await sleep(500);
    const health = await timed('healthz');

    assert.equal(health.response.status, 200);
    assert.equal(health.text, 'ok');
    assert.ok(health.ms < 1_000, `healthz took ${Math.round(health.ms)} ms during a render`);

    const { response, text, ms } = await page;

    t.diagnostic(
      `/en ${Math.round(ms)} ms, healthz ${Math.round(health.ms)} ms with a ${API_DELAY_MS} ms API`,
    );

    // the start address cannot tell whether a home Page exists: 503, never the starter start page (issue 1133)
    assert.equal(response.status, 503);
    assert.ok(ms < PAGE_BUDGET_MS, `/en took ${Math.round(ms)} ms with a slow API`);
    assert.doesNotMatch(text, /<bx-(?:starter-)?start-page/);
    assert.equal(FONT_RULE.exec(text), null, 'a theme that came too late is not applied');

    // the late answer arrives after the render: the server neither crashes nor hangs
    await sleep(Math.max(0, API_DELAY_MS + 500 - (performance.now() - started)));
    assert.equal(ssr.process.exitCode, null, 'the SSR server is still running');
    delay = 0;
    const again = await timed(`/${DEFAULT}`);

    assert.equal(again.response.status, 200);
    assert.equal(FONT_RULE.exec(again.text)?.[1], 'Georgia');
  });
});

// Issue 1133: a cold start whose first API calls fail must not serve the starter start page with 200.
describe('start address while the API is down', () => {
  let down;
  let ssr;

  before(async () => {
    down = createHttpServer((_req, res) => res.writeHead(503).end());
    down.listen(0, '127.0.0.1');
    await once(down, 'listening');
    ssr = await startSsr({ SSR_API_BASE_URL: `http://127.0.0.1:${down.address().port}` });
  });

  after(() => {
    ssr?.process.kill();
    down?.close();
  });

  it('answers 503 with Retry-After and no-store, without the start page', async () => {
    const response = await fetch(new URL(`/${DEFAULT}`, `${ssr.base}/`), { redirect: 'manual' });
    const html = await response.text();

    assert.equal(response.status, 503);
    assert.ok(Number(response.headers.get('retry-after')) > 0);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(html, /<bx-(?:starter-)?start-page/);
  });

  // Issue 3036: a page whose data cannot be loaded is not taken out of the index, whatever kind of page it is
  for (const page of [
    '',
    'legal-notice',
    'privacy',
    'contact',
    'newsletter',
    'blog',
    'no-such-page',
  ]) {
    it(`answers 503 without noindex for "${page}"`, async () => {
      const first = await fetch(new URL(`/${DEFAULT}/${page}`, `${ssr.base}/`));
      const html = await first.text();

      assert.equal(first.status, 503);
      assert.doesNotMatch(html, /noindex/);
      assert.equal(first.headers.get('x-robots-tag'), null);
    });
  }
});

// Issue 2858: `fetch` waits five minutes for an API that accepts the connection and never answers.
describe('an API that accepts and never answers, or answers late', () => {
  const LIMIT_MS = 10_000;
  const LATE_MS = 5_000;
  const LATE_PAGE = {
    id: 'late',
    kind: 'page',
    name: 'Late page',
    locale: DEFAULT,
    path: 'late-page',
    href: `/${DEFAULT}/late-page`,
    alternates: [],
    breadcrumbs: [],
    children: [],
    items: [],
    total: 0,
    page: 1,
    pages: 1,
    content: {
      id: 'late-content',
      locale: DEFAULT,
      title: 'Late page',
      slug: 'late-page',
      excerpt: '',
      bodyHtml: '',
      kind: 'page',
      publishedAt: null,
      teaserMediaId: null,
      teaserMedia: null,
      categoryIds: [],
      alternates: [],
      seo: { title: '', description: '', noindex: false, nofollow: false },
      blocks: [{ id: 'text', type: 'text', fields: { body: { html: '<p>Worth the wait</p>' } } }],
    },
  };
  // what stays without an answer: everything, or the operator data only
  let silent = () => true;
  let api;
  let ssr;

  const timed = async path => {
    const start = performance.now();
    const response = await fetch(new URL(path, `${ssr.base}/`), {
      redirect: 'manual',
      signal: AbortSignal.timeout(LIMIT_MS),
    });

    return { response, html: await response.text(), ms: performance.now() - start };
  };

  before(async () => {
    api = createHttpServer((req, res) => {
      if (silent(req.url)) return;
      if (req.url?.startsWith('/api/site')) {
        res
          .writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify({ siteName: 'Starter', modules: [] }));
        return;
      }
      if (req.url?.startsWith(`/api/pages/${DEFAULT}/late-page`)) {
        sleep(LATE_MS).then(() =>
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(LATE_PAGE)),
        );
        return;
      }
      res.writeHead(503).end();
    });
    api.listen(0, '127.0.0.1');
    await once(api, 'listening');
    ssr = await startSsr({ SSR_API_BASE_URL: `http://127.0.0.1:${api.address().port}` });
  });

  after(() => {
    ssr?.process.kill();
    api?.closeAllConnections();
    api?.close();
  });

  for (const [name, path] of [
    ['the start address', `/${DEFAULT}`],
    ['an ordinary page', `/${DEFAULT}/some-page`],
  ]) {
    it(`gets 503 for ${name} within ${LIMIT_MS / 1000} s`, async t => {
      silent = () => true;
      const { response, ms } = await timed(path);

      t.diagnostic(`${path} ${Math.round(ms)} ms`);
      assert.equal(response.status, 503);
      assert.ok(Number(response.headers.get('retry-after')) > 0);
    });
  }

  it('shows the page without the operator when only the operator data are missing', async t => {
    silent = url => url === '/api/operator';
    const { response, html, ms } = await timed(`/${DEFAULT}`);

    t.diagnostic(`/${DEFAULT} ${Math.round(ms)} ms`);
    assert.equal(response.status, 200);
    assert.match(html, /<footer\b/);
  });

  it(`shows a page whose own request takes ${LATE_MS / 1000} s`, async t => {
    silent = () => false;
    const { response, html, ms } = await timed(`/${DEFAULT}/late-page`);

    t.diagnostic(`/${DEFAULT}/late-page ${Math.round(ms)} ms`);
    assert.equal(response.status, 200);
    assert.match(html, /Worth the wait/);
    assert.ok(ms >= LATE_MS, 'the page waited for its request');
  });
});

describe('server-rendered pages', () => {
  it('offers language controls only when the effective site configuration offers a choice', async () => {
    const html = await (await get(`/${DEFAULT}`)).text();
    const anchors = [...html.matchAll(/<a\b[^>]*>/g)].map(([tag]) => tag);
    const languages = [
      ...new Set(
        anchors.flatMap(tag => {
          const language = /\bhreflang="([a-z]{2})"/.exec(tag)?.[1];
          return language ? [language] : [];
        }),
      ),
    ];
    const ordered = [...new Set([...configuredLanguageOrder(siteSource), ...LOCALES])].filter(
      locale => LOCALES.includes(locale),
    );
    assert.deepEqual(languages, LOCALES.length > 1 ? ordered : []);
    if (LOCALES.length === 1) assert.doesNotMatch(html, /<bx-language-(?:switch|menu)\b/);
  });

  it('renders a lazy core quote in order with eager text in the server HTML', async () => {
    const response = await get(`/${DEFAULT}/lazy-blocks`);
    const html = await response.text();

    assert.equal(response.status, 200);
    assert.match(
      html,
      /<bx-text-block\b[^>]*>[\s\S]*?Eager block after lazy[\s\S]*?<\/bx-text-block>/,
    );
    assert.match(
      html,
      /<bx-quote-block\b[^>]*>[\s\S]*?Lazy core block in SSR[\s\S]*?<\/bx-quote-block>/,
    );
    assert.ok(html.indexOf('Eager block after lazy') < html.indexOf('Lazy core block in SSR'));
  });

  it('includes the lazy project example in the server HTML before eager text', {
    skip: !/['"]x-demo['"]\s*:/.test(appConfigSource), // A build-out can remove the starter example.
  }, async () => {
    const response = await get(`/${DEFAULT}/lazy-blocks`);
    const html = await response.text();

    assert.equal(response.status, 200);
    assert.match(
      html,
      /<bx-demo-block\b[^>]*>[\s\S]*?Lazy project block in SSR[\s\S]*?<\/bx-demo-block>/,
    );
    assert.ok(html.indexOf('Lazy project block in SSR') < html.indexOf('Eager block after lazy'));
  });

  for (const lang of LOCALES) {
    it(`/${lang} is rendered with lang="${lang}" and a translated headline`, async () => {
      const response = await get(`/${lang}`);
      const html = await response.text();

      assert.equal(response.status, 200);
      assert.match(html, new RegExp(`<html lang="${lang}"`));
      // the hero template renders a real `h1`; the hero greets a name in spans
      const headline = (/<h1[^>]*>(.*?)<\/h1>/s.exec(html)?.[1] ?? '')
        .replace(/<[^>]+>/g, '')
        .trim();

      assert.ok(headline.length >= 5, `level 1 heading too short: "${headline}"`);
      checkLayerOrder(html);
      assert.match(
        html,
        new RegExp(
          `<link rel="preload" href="${RegExp.escape(mainFont)}" as="font" type="font/woff2" crossorigin`,
        ),
      );
    });
  }

  it('answers a page in its own language', async () => {
    const html = await (await get(`/${other(0)}`)).text();

    assert.match(html, new RegExp(`<html lang="${other(0)}"`));
    if (starterHome) {
      assert.match(html, new RegExp(START_TITLES[other(0)]));
    }
  });

  it('answers an unknown page below a language with 404', async () => {
    assert.equal((await get(`/${DEFAULT}/does-not-exist`)).status, 404);
  });

  it('answers encoded unknown website paths with 404', async () => {
    for (const path of [`/${DEFAULT}/%C3%BCber`, `/${DEFAULT}/zzz%5cfoo`]) {
      assert.equal((await get(path)).status, 404, path);
    }
  });

  it('keeps an unavailable managed-page lookup distinct from a missing route', async () => {
    const response = await get(`/${DEFAULT}/pages-api-down`);
    assert.equal(response.status, 503);
    // a page that could not be read may well exist: no "noindex" (issue 3036)
    assert.doesNotMatch(await response.text(), /noindex/);
  });

  it('rejects an unlisted Host header', async () => {
    // fetch cannot override the Host header, so this one goes through node:http
    const status = await new Promise((resolve, reject) => {
      request(`${base}/${DEFAULT}`, { headers: { host: 'evil.example' } }, response => {
        response.resume();
        resolve(response.statusCode);
      })
        .on('error', reject)
        .end();
    });

    assert.equal(status, 400);
  });
});

// Page metadata (R-23-16): the server-rendered head carries title, description, canonical and the hreflang alternates
// without JavaScript; the not-found page and the style guide are noindex without canonical and alternates.
describe('page metadata', () => {
  const links = html => [...html.matchAll(/<link\b[^>]*data-bx-seo[^>]*>/g)].map(match => match[0]);
  const attribute = (tag, name) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
  const text = value =>
    value?.replace(
      /&(amp|quot|lt|gt|#39);/g,
      (_, entity) => ({ amp: '&', quot: '"', lt: '<', gt: '>', '#39': "'" })[entity],
    );
  const robots = html => /<meta name="robots" content="([^"]*)"/.exec(html)?.[1];
  const description = html => text(/<meta name="description" content="([^"]*)"/.exec(html)?.[1]);
  const assertNotFoundDescription = (html, lang) => {
    assert.equal([...html.matchAll(/<meta\b[^>]*name="description"[^>]*>/g)].length, 1);
    assert.equal(
      description(html),
      publicTranslation(lang, 'error.notFound.description', frontend),
    );
  };
  const title = html => text(/<title>([^<]*)<\/title>/.exec(html)?.[1]);

  it('gives the start page of every language title, description, canonical and an alternate per language plus x-default', async () => {
    for (const lang of LOCALES) {
      const html = await (await get(`/${lang}`)).text();
      const tags = links(html);
      const canonical = tags.filter(tag => attribute(tag, 'rel') === 'canonical');
      const alternates = tags.filter(tag => attribute(tag, 'rel') === 'alternate');

      assert.ok(title(html).length > 3, `${lang} title`);
      if (starterHome) {
        assert.equal(title(html), START_TITLES[lang]);
        assert.ok(
          description(html).length > 40 && description(html).length <= 160,
          `${lang} description`,
        );
      }
      assert.equal(robots(html), undefined, `${lang} is indexable`);
      assert.deepEqual(
        canonical.map(tag => attribute(tag, 'href')),
        [`${base}/${lang}`],
      );
      assert.deepEqual(
        alternates.map(tag => [attribute(tag, 'hreflang'), attribute(tag, 'href')]),
        [
          ...LOCALES.map(code => [code, `${base}/${code}`]), // the alternates keep the order of the site
          ['x-default', `${base}/${DEFAULT}`],
        ],
      );
    }
  });

  it('renders independent contact and legal metadata in every offered language with a site suffix and query-free canonical', async () => {
    for (const lang of LOCALES) {
      for (const page of ['contact', 'legal-notice', 'privacy']) {
        const response = await fetch(new URL(`/${lang}/${page}?enquiry=meta-canary-1442`, base));
        const html = await response.text();
        const heading = title(html);
        const summary = description(html);

        assert.equal(response.status, 200, `${lang} ${page}`);
        assert.match(heading, /.+ · .+$/, `${lang} ${page} site suffix`);
        assert.ok(
          summary?.trim().length > 0 && summary.length <= 160,
          `${lang} ${page} description`,
        );
        assert.doesNotMatch(heading + summary, /meta-canary-1442/);
        assert.deepEqual(
          links(html)
            .filter(tag => attribute(tag, 'rel') === 'canonical')
            .map(tag => attribute(tag, 'href')),
          [new URL(response.url).origin + new URL(response.url).pathname],
        );
        if (page !== 'contact') {
          assert.match(html, /<h1[^>]*>Independent legal content heading<\/h1>/);
          assert.doesNotMatch(heading, /Independent legal content heading/);
        }
      }
    }
  });

  it('serves contact and thanks as 404 without loading the form or calling inactive APIs while legal pages remain available', async () => {
    // Follow installed canonical aliases without allowing a redirect to leave this SSR fixture.
    const canonical = async path => {
      let url = new URL(path, base);
      for (let redirects = 0; redirects < 10; redirects++) {
        assert.equal(url.origin, new URL(base).origin);
        const response = await get(url);
        if (![301, 302, 303, 307, 308].includes(response.status)) return response;
        const location = response.headers.get('location');
        assert.ok(location, 'Canonical redirect must provide a location');
        url = new URL(location, url);
      }
      assert.fail('Canonical route exceeded the redirect limit');
    };
    contactActive = false;
    apiRequests.length = 0;
    try {
      for (const path of ['contact', 'contact/thanks']) {
        const response = await canonical(`/${DEFAULT}/${path}`);
        const html = await response.text();
        assert.equal(response.status, 404, path);
        assert.doesNotMatch(html, /<bx-contact-form\b|action="\/contact"/);
        assert.doesNotMatch(html, /fixture@example\.invalid|mailto:/i);
      }
      const legal = await canonical(`/${DEFAULT}/legal-notice`);
      assert.equal(legal.status, 200);
      const html = await legal.text();
      assert.match(html, /Independent legal content heading/);
      if (STARTER_FOOTER) {
        assert.match(html, /<bx-public-footer\b/);
        assert.match(html, /Core operator fixture/);
        assert.match(html, /Core fixture street 42/);
        assert.match(html, /12345 Fixture city/);
        assert.match(html, /href="https:\/\/core-operator\.example\.invalid\/"/);
        // PublicContacts keeps masked contact rows inert until hydration; the website remains plain public data.
        assert.match(html, /<bx-public-contacts\b/);
      }
      assert.doesNotMatch(html, /fixture@example\.invalid|mailto:/i);
      assert.ok(apiRequests.some(path => path.startsWith('/api/site')));
      assert.deepEqual(
        apiRequests.filter(path => /^\/api\/(?:forms\/token|contact)(?:[/?]|$)/.test(path)),
        [],
      );
    } finally {
      contactActive = true;
    }
  });

  it('ignores X-Forwarded-* for the origin unless the proxy headers are trusted', async () => {
    const html = await (await get(`/${DEFAULT}`, { 'x-forwarded-proto': 'https' })).text();

    assert.match(links(html)[0], new RegExp(`href="${base}/${DEFAULT}"`));
  });

  it('marks the unknown page 404 and noindex, with a translated title and no canonical or alternates', async () => {
    const lang = LOCALES.includes('de') ? 'de' : DEFAULT;
    const response = await get(`/${lang}/does-not-exist`);
    const html = await response.text();

    assert.equal(response.status, 404);
    assert.ok(title(html).length > 3, 'translated title');
    assert.equal(title(html), publicTranslation(lang, 'error.notFound.title', frontend));
    assert.equal(robots(html), 'noindex');
    assertNotFoundDescription(html, lang);
    assert.deepEqual(links(html), []);
    assert.match(html, new RegExp(`<h1[^>]*>${title(html)}</h1>`));
  });

  it('keeps the style guide closed with 503 while the session check fails (#3053)', async () => {
    sessionStatus = 503;
    try {
      const response = await get(`/${DEFAULT}/styleguide/basics`);
      const html = await response.text();

      assert.equal(response.status, 503);
      assert.equal(response.headers.get('retry-after'), '5');
      assert.match(response.headers.get('cache-control') ?? '', /no-store/);
      assert.doesNotMatch(html, /<bx-styleguide-(?:layout|section|toc|page-frame)\b/);
      assert.equal(robots(html), 'noindex');
    } finally {
      sessionStatus = 401;
    }
  });

  it('returns 404 without style guide content to an anonymous request', async () => {
    for (const path of [`/${other(3)}/styleguide`, `/${other(3)}/styleguide/basics`]) {
      const response = await get(path);
      const html = await response.text();

      assert.equal(response.status, 404);
      assert.match(html, /<bx-not-found-page\b/);
      assert.doesNotMatch(html, /<bx-styleguide-(?:layout|section|toc|page-frame)\b/);
      assert.equal(robots(html), 'noindex');
      assertNotFoundDescription(html, other(3));
      assert.deepEqual(links(html), []);
    }
  });
});

// Trusted proxy headers (NG_TRUST_PROXY_HEADERS, production Compose): behind nginx and Caddy the absolute origin of
// canonical and hreflang comes from X-Forwarded-Proto/-Host/-Port; the host is still checked against NG_ALLOWED_HOSTS.
describe('behind a trusted proxy', () => {
  let proxied;
  let proxiedBase;

  before(async () => {
    const port = await freePort();

    proxiedBase = `http://localhost:${port}`;
    proxied = spawn(process.execPath, [server], {
      env: {
        ...process.env,
        SSR_PORT: String(port),
        NG_ALLOWED_HOSTS: 'localhost,127.0.0.1',
        SSR_API_BASE_URL: `http://127.0.0.1:${pageApi.address().port}`,
        NG_TRUST_PROXY_HEADERS: 'x-forwarded-proto,x-forwarded-host,x-forwarded-port',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForReady(proxied, 'SSR server');
  });

  after(() => proxied?.kill());

  const forwarded = (path, headers) =>
    fetch(new URL(path, `${proxiedBase}/`), { redirect: 'manual', headers });
  const hrefs = html =>
    [...html.matchAll(/<link\b[^>]*data-bx-seo[^>]*>/g)].map(
      match => /\bhref="([^"]*)"/.exec(match[0])?.[1],
    );

  it('builds https URLs with a non-default public port from the forwarded headers', async () => {
    const response = await forwarded(`/${other(0)}`, {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'localhost:8443',
    });
    const urls = hrefs(await response.text());

    assert.equal(response.status, 200);
    assert.equal(
      urls.length,
      LOCALES.length + 2,
      'canonical, an alternate per language and x-default',
    );
    assert.ok(
      urls.every(url => url.startsWith('https://localhost:8443/')),
      urls.join(' '),
    );
    assert.equal(urls[0], `https://localhost:8443/${other(0)}`);
  });

  it('takes the port from X-Forwarded-Port when the forwarded host has none', async () => {
    const response = await forwarded(`/${DEFAULT}`, {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'localhost',
      'x-forwarded-port': '8443',
    });

    assert.equal(hrefs(await response.text())[0], `https://localhost:8443/${DEFAULT}`);
  });

  it('rejects a forged or unlisted forwarded host and an invalid scheme with 400', async () => {
    for (const headers of [
      { 'x-forwarded-host': 'evil.example' },
      { 'x-forwarded-host': 'evil.example:8443', 'x-forwarded-proto': 'https' },
      { 'x-forwarded-host': 'localhost/evil' },
      { 'x-forwarded-proto': 'javascript' },
    ]) {
      assert.equal((await forwarded(`/${DEFAULT}`, headers)).status, 400, JSON.stringify(headers));
    }
  });
});

// Appearance (R-93-06, R-23-10, R-23-11, R-23-16): the response carries the active scheme and theme without JavaScript.
// With the cookie `bx_scheme` the server writes data-scheme and only that scheme into <style id="bx-theme">; without it
// (or with "system") both schemes, because only the browser knows the system setting, and the init script in the head
// applies it before the first paint. `bx_theme` picks data-theme.
describe('theme', () => {
  const htmlTag = html => /<html\b[^>]*>/.exec(html)[0];
  const themeStyle = html => /<style id="bx-theme"[^>]*>([^<]*)<\/style>/.exec(html)?.[1];
  const page = async cookie => (await get(`/${DEFAULT}`, cookie ? { cookie } : {})).text();

  it('answers a dark cookie with data-scheme="dark", color-scheme and only the dark variables', async () => {
    const html = await page('bx_scheme=dark');

    // a light-only site ignores the cookie: the page is light and carries no dark variables
    assert.match(htmlTag(html), new RegExp(`^<html [^>]*data-scheme="${DARK_REQUEST}"`));
    assert.match(htmlTag(html), /data-theme="basic"/);
    assert.match(htmlTag(html), new RegExp(`color-scheme: ${DARK_REQUEST}`));
    assert.match(
      themeStyle(html),
      new RegExp(
        `^html\\[data-theme="basic"\\]\\[data-scheme="${DARK_REQUEST}"\\]\\{color-scheme:${DARK_REQUEST};--bx-primary:#[0-9a-f]{6};`,
      ),
    );
    assert.doesNotMatch(
      themeStyle(html),
      SCHEME_PINNED ? /data-scheme="dark"/ : /data-scheme="light"/,
    );

    if (APPEARANCE_MENU) {
      assert.match(html, /<button[^>]*aria-pressed="true"/);
    } else {
      assert.doesNotMatch(html, /<bx-theme-toggle/);
    }
  });

  it('answers a light cookie with data-scheme="light" and with only the light variables', async () => {
    const html = await page('bx_scheme=light');

    assert.match(htmlTag(html), /data-scheme="light"/);
    assert.doesNotMatch(htmlTag(html), /dark/);
    assert.match(htmlTag(html), /color-scheme: light/);
    assert.match(
      themeStyle(html),
      /^html\[data-theme="basic"\]\[data-scheme="light"\]\{color-scheme:light;--bx-primary:#[0-9a-f]{6};/,
    );
    assert.doesNotMatch(themeStyle(html), /data-scheme="dark"/);

    if (APPEARANCE_MENU) {
      assert.match(html, /<button[^>]*aria-pressed="false"/);
    } else {
      assert.doesNotMatch(html, /<bx-theme-toggle/);
    }
  });

  it('answers a request without cookie with the light page, both variable sets and the init script', async () => {
    const html = await page();
    const script = /<script nonce="[^"]+">([^<]*bx_scheme[^<]*)<\/script>/.exec(html)?.[1];

    assert.match(htmlTag(html), /data-scheme="light"/);
    assert.ok(script, 'inline init script reading bx_scheme and bx_theme');
    assert.match(script, /setAttribute\('data-scheme'/);

    if (SCHEME_PINNED) {
      // light only: the server writes the light style alone and the meta tag says light
      assert.match(
        themeStyle(html),
        /^html\[data-theme="basic"\]\[data-scheme="light"\]\{color-scheme:light;/,
      );
      assert.doesNotMatch(themeStyle(html), /data-scheme="dark"/);
      assert.match(html, /<meta name="color-scheme" content="light">/);
      assert.match(script, /data-scheme-pinned/);
    } else {
      assert.match(
        themeStyle(html),
        /^html\[data-theme="basic"\]\[data-scheme="light"\]\{color-scheme:light;.*\}html\[data-theme="basic"\]\[data-scheme="dark"\]\{color-scheme:dark;/,
      );
      assert.match(html, /<meta name="color-scheme" content="light dark">/);
      assert.match(script, /prefers-color-scheme: dark/);
    }

    assert.match(script, /setAttribute\('data-theme'/);
    assert.ok(
      html.indexOf(script) < html.indexOf('<style id="bx-theme"'),
      'the script runs before the theme style',
    );
    assert.ok(
      html.indexOf(script) < html.indexOf('<link rel="stylesheet"'),
      'the script runs before the stylesheet',
    );
    assert.ok(html.split('bx-').length > 1, 'bx- variables are in the HTML without JavaScript');
  });

  it('ignores cookies with other values like no cookie', async () => {
    const html = await page('bx_scheme=blue; bx_theme=nope');

    assert.match(htmlTag(html), /data-scheme="light"/);
    assert.match(htmlTag(html), /data-theme="basic"/);

    if (SCHEME_PINNED) {
      assert.doesNotMatch(themeStyle(html), /data-scheme="dark"/);
    } else {
      assert.match(themeStyle(html), /data-scheme="dark"\]\{color-scheme:dark;/);
    }
  });

  // the themes tokens.json declares: the starter has four, a build-out may keep only basic (issue 1099, 1126)
  const declaredThemes = Object.keys(
    JSON.parse(readFileSync(join(frontend, '..', 'design', 'tokens.json'), 'utf8')).themes,
  );
  // a light-only site has no theme menu and keeps SITE_DEFAULT_THEME (#1162, #1225)
  const chosen = SCHEME_PINNED ? undefined : declaredThemes.find(id => id !== 'basic');

  it('writes the theme of the bx_theme cookie into data-theme and only that theme into the style block', async () => {
    // a declared theme is applied; with only basic declared, the starter theme "indigo" is unknown and ignored
    const theme = chosen ?? 'basic';
    const html = await page(`bx_theme=${chosen ?? 'indigo'}; bx_scheme=dark`);

    assert.match(htmlTag(html), new RegExp(`data-theme="${theme}"`));
    assert.match(
      themeStyle(html),
      new RegExp(
        `^html\\[data-theme="${theme}"\\]\\[data-scheme="${DARK_REQUEST}"\\]\\{color-scheme:${DARK_REQUEST};`,
      ),
    );

    for (const other of declaredThemes.filter(id => id !== theme)) {
      assert.doesNotMatch(themeStyle(html), new RegExp(`data-theme="${other}"`));
    }
  });

  it('keeps the theme on other pages and languages', async () => {
    for (const path of [`/${other(0)}`, `/${other(1)}/does-not-exist`]) {
      const html = await (await get(path, { cookie: 'bx_scheme=dark' })).text();

      assert.match(htmlTag(html), new RegExp(`data-scheme="${DARK_REQUEST}"`), path);
      assert.equal(/<bx-theme-toggle/.test(html), APPEARANCE_MENU, path);
    }
  });

  it('varies the page by cookie so that a shared cache cannot mix the themes', async () => {
    assert.match((await get(`/${DEFAULT}`)).headers.get('vary'), /\bCookie\b/i);
  });
});

describe('self-hosted fonts and styles', () => {
  it('preloads the same Jost URL that CSS requests and has no external resource URLs', async () => {
    const html = await (await get(`/${DEFAULT}`)).text();
    const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(match => match[1]);
    // canonical and hreflang links (data-bx-seo) name pages of the site, they are no loaded resources
    const links = [...html.matchAll(/<link\b[^>]*>/gi)]
      .map(match => match[0])
      .filter(link => !link.includes('data-bx-seo'));

    for (const link of links) {
      assert.doesNotMatch(link, /(?:href|src)\s*=\s*["']?(?:https?:)?\/\//i);
      if (/rel="stylesheet"/.test(link)) {
        const response = await get(/href="([^"]+)"/.exec(link)[1]);

        assert.equal(response.status, 200);
        styles.push(await response.text());
      }
    }

    const css = styles.join('\n');

    assert.doesNotMatch(css, /(?:@import\s*(?:url\(\s*)?|url\(\s*)["']?(?:https?:)?\/\//i);
    assert.match(css, new RegExp(`src:\\s*url\\(["']?${RegExp.escape(mainFont)}["']?\\)`));

    const fonts = [mainFont];

    for (const subset of ['latin', 'latin-ext']) {
      fonts.push(`/fonts/jetbrains-mono/files/jetbrains-mono-${subset}-wght-normal.woff2`);
    }

    for (const path of fonts) {
      const response = await get(path);
      const bytes = new Uint8Array(await response.arrayBuffer());

      assert.equal(response.status, 200, path);
      assert.match(response.headers.get('content-type'), /^font\/woff2/);
      assert.equal(response.headers.get('cache-control'), 'no-cache');
      assert.deepEqual([...bytes.slice(0, 4)], [119, 79, 70, 50], 'WOFF2 signature');
      assert.ok(css.includes(path), `CSS must use the stable URL ${path}`);
    }

    assert.match(css, new RegExp(`font-family:\\s*["']?${mainFamily}["']?`));
    assert.doesNotMatch(
      css,
      /\/fonts\/(?!jost\/|jetbrains-mono\/|brand\/)/,
      'only the Jost, JetBrains Mono and build-out font folders',
    );
    assert.equal((await get('/fonts/jost/OFL.txt')).status, 200);
    assert.equal((await get('/fonts/jetbrains-mono/LICENSE')).status, 200);
  });
});
