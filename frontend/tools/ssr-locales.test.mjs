// SSR test of narrowed languages (issue 1093, #1022): builds the public app once more with a `site.ts` that offers only
// de, en, fr, it, nl (default de) and checks what the production server renders and routes. The bundler may drop the
// side-effect import that applies the configured languages (`define-locales.ts`, `sideEffects` in package.json), which
// no jest spec can see. Needs `yarn tokens:build`; run with `yarn ssr:locales`. Builds into dist/ssr-locales.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { dirname, join, relative } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

import { configuredLanguageOrder } from './language-order.mjs';
import { waitForReady } from './server-start.mjs';

const frontend = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(frontend, 'dist', 'ssr-locales');
const OFFERED_SET = ['de', 'en', 'fr', 'it', 'nl']; // SITE_LOCALES of tools/fixtures/site-narrowed.ts, in its order
// the configured `SITE_HEADER.languageOrder` goes first (a build-out may set it), the others follow in the
// order of the site
const OFFERED = (() => {
  const first = configuredLanguageOrder(
    readFileSync(join(frontend, 'libs/project/site.ts'), 'utf8'),
  ).filter(lang => OFFERED_SET.includes(lang));

  return [...new Set([...first, ...OFFERED_SET])];
})();
const servers = [];
let base;
let api;

/** A tsconfig for the public app whose `@project/site` is the narrowed fixture. */
function narrowedTsconfig() {
  const ts = createRequire(import.meta.url)('typescript');
  const root = ts.readConfigFile(join(frontend, 'tsconfig.json'), ts.sys.readFile).config;
  const paths = Object.fromEntries(
    Object.entries(root.compilerOptions.paths).map(([alias, targets]) => [
      alias,
      alias === '@project/site'
        ? [join(frontend, 'tools/fixtures/site-narrowed.ts')]
        : targets.map(target => join(frontend, target)),
    ]),
  );

  mkdirSync(out, { recursive: true });
  writeFileSync(
    join(out, 'tsconfig.json'),
    JSON.stringify({
      extends: join(frontend, 'apps/public/tsconfig.app.json'),
      compilerOptions: { paths },
    }),
  );

  return join(out, 'tsconfig.json');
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

/** Starts the narrowed build on a free port and resolves with its address. */
async function startServer() {
  const port = await freePort();
  const server = spawn(process.execPath, [join(out, 'app', 'server', 'server.mjs')], {
    env: {
      ...process.env,
      SSR_PORT: String(port),
      NG_ALLOWED_HOSTS: 'localhost,127.0.0.1',
      SSR_API_BASE_URL: `http://127.0.0.1:${api.address().port}`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  servers.push(server);
  await waitForReady(server, 'SSR server');

  return `http://localhost:${port}`;
}

const get = (path, at = base) => fetch(new URL(path, `${at}/`), { redirect: 'manual' });

const catalogue = path => JSON.parse(readFileSync(join(frontend, path), 'utf8'));

/** The files of the built server that hold the core texts of a language, found by its longer plain texts. */
function builtCoreTexts(lang) {
  const texts = value =>
    typeof value === 'string' ? [value] : Object.values(value).flatMap(texts);
  const plain = texts(catalogue(`libs/core/i18n/${lang}/core.json`))
    .filter(text => /^[A-Za-z ,.]{40,}$/.test(text))
    .slice(0, 5);
  const directory = join(out, 'app', 'server');
  const files = readdirSync(directory)
    .filter(file => file.endsWith('.mjs'))
    .map(file => join(directory, file))
    .filter(file => {
      const source = readFileSync(file, 'utf8');

      return plain.every(text => source.includes(text));
    });

  assert.equal(plain.length, 5, `the ${lang} core texts have no plain texts to look for`);
  assert.ok(files.length > 0, `no built file holds the ${lang} core texts`);

  return files;
}

before(async () => {
  rmSync(out, { recursive: true, force: true });

  const built = spawnSync(
    'yarn',
    [
      'ng',
      'build',
      'public',
      '--output-path',
      relative(frontend, join(out, 'app')),
      '--ts-config',
      relative(frontend, narrowedTsconfig()),
    ],
    {
      cwd: frontend,
      stdio: 'inherit',
    },
  );

  assert.equal(built.status, 0, 'the narrowed build failed');

  // the API is unreachable, except that a managed page is positively missing (as in tools/ssr-smoke.test.mjs)
  api = createHttpServer((req, res) => {
    // readable site settings without a home Page; the start address answers 503 when they cannot be read (issue 1133)
    if (req.url?.startsWith('/api/site')) {
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ siteName: 'Starter' }));
      return;
    }
    res.writeHead(req.url?.startsWith('/api/pages/') ? 404 : 503).end();
  });
  api.listen(0, '127.0.0.1');
  await once(api, 'listening');

  base = await startServer();
});

after(() => {
  for (const server of servers) server.kill();
  api?.close();
  rmSync(out, { recursive: true, force: true });
});

describe('a site narrowed to de, en, fr, it, nl with German as the default', () => {
  it('leads / and unknown language prefixes to the default language', async () => {
    const root = await get('/');

    assert.equal(root.status, 302);
    assert.equal(root.headers.get('location'), '/de');
    assert.equal((await get('/pl')).headers.get('location'), '/de/pl');
    assert.equal((await get('/es')).headers.get('location'), '/de/es');
  });

  it('answers a disabled language with the not-found page, an offered one with 200', async () => {
    assert.equal((await get('/de/pl')).status, 404);
    assert.equal((await get('/de/es')).status, 404);

    for (const lang of OFFERED) {
      assert.equal((await get(`/${lang}`)).status, 200, lang);
    }
  });

  // A build-out may offer a language without project texts (the German sample project has German ones only).
  it('renders every offered language with the texts of that language', async () => {
    for (const lang of OFFERED) {
      const html = await (await get(`/${lang}`)).text();
      const project = `libs/project/i18n/${lang}/pages.json`;
      const own = existsSync(join(frontend, project)) ? catalogue(project) : {};
      const { skipToContent } = {
        ...catalogue(`libs/core/i18n/${lang}/core.json`).nav,
        ...own.nav,
      };

      assert.match(html, new RegExp(`<html lang="${lang}"`));
      assert.ok(html.includes(skipToContent), `/${lang} does not say "${skipToContent}"`);
    }
  });

  it('links exactly the offered languages in the language switch', async () => {
    const html = await (await get('/de')).text();
    // the switch appears in the header, the menu and the footer
    const links = [
      ...new Set(
        [...html.matchAll(/<a\b[^>]*\bhreflang="([a-z]{2})"[^>]*\bhref="([^"]*)"/g)].map(
          ([, lang, href]) => `${lang} ${href}`,
        ),
      ),
    ];

    assert.deepEqual(
      links,
      OFFERED.map(lang => `${lang} /${lang}`),
    );
    assert.doesNotMatch(html, /href="\/(?:pl|es)(?:["/])/);
  });

  it('lists the offered languages as alternates and points x-default at the default language', async () => {
    const html = await (await get('/de')).text();
    const alternates = [...html.matchAll(/<link\b[^>]*data-bx-seo[^>]*>/g)]
      .map(([tag]) => tag)
      .filter(tag => /\brel="alternate"/.test(tag))
      .map(tag => [/\bhreflang="([^"]*)"/.exec(tag)?.[1], /\bhref="([^"]*)"/.exec(tag)?.[1]]);

    assert.deepEqual(alternates, [
      ...OFFERED_SET.map(lang => [lang, `${base}/${lang}`]),
      ['x-default', `${base}/de`],
    ]);
  });
});

// Issue 2855: Angular answers nothing when the navigation fails, and Express made "not found" of it.
describe('a language whose texts exist and cannot be loaded', () => {
  let broken;

  before(async () => {
    for (const file of builtCoreTexts('nl')) rmSync(file);
    broken = await startServer();
  });

  it('answers 503 with Retry-After and no-store, never "not found"', async () => {
    const response = await get('/nl', broken);

    assert.equal(response.status, 503);
    assert.ok(Number(response.headers.get('retry-after')) > 0);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(await response.text(), 'Service Unavailable');
  });

  it('keeps the other languages, and an address nobody serves is still not found', async () => {
    assert.equal((await get('/de', broken)).status, 200);
    assert.equal((await get('/de/gibt-es-nicht', broken)).status, 404);
    assert.equal((await get('/api/gibt-es-nicht', broken)).status, 404);
  });
});
