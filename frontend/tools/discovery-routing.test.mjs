import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { PassThrough, Writable } from 'node:stream';
import { it } from 'node:test';
import { URL } from 'node:url';

import proxy from '../proxy.conf.mjs';

import { BACKEND_ROUTES, DEV_PROXY_PATTERN, devProxyDecision } from './dev-proxy-routing.mjs';

const proxied = path => Object.keys(proxy).some(pattern => new RegExp(pattern).test(path));

it('defaults the application and both Compose layers to indexable without mode helpers', () => {
  const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
  assert.match(read('backend/config/services.yaml'), /env\(ROBOTS_NOINDEX\): '0'/);
  for (const service of ['php', 'caddy']) {
    assert.match(read(`docker-compose.${service}.yml`), /ROBOTS_NOINDEX: \$\{ROBOTS_NOINDEX:-0\}/);
  }
});

it('forwards exactly the root discovery documents before native SSR language routing', () => {
  for (const path of ['/sitemap.xml', '/robots.txt', '/sitemap.xml?language=de', '/robots.txt?x=1'])
    assert.equal(proxied(path), true, path);
  for (const path of [
    '/',
    '/de',
    '/de/blog',
    '/de/robots.txt',
    '/sitemapXxml',
    '/robotsXtxt',
    '/robots.txt/extra',
  ]) {
    assert.equal(proxied(path), false, path);
  }
});

const candidate = new RegExp(DEV_PROXY_PATTERN);
const websitePaths = [
  '/de/%C3%BCber',
  '/de/%c3%bcber',
  '/de/zzz%5cfoo',
  '/de/zzz%5Cfoo',
  '/de/zzzunknown%0d%0a',
  '/de/zzzunknown%0D%0A',
  '/de/zzz%2f..',
  '/de/zzz%2F..',
  '/%2561pi/example',
  '/de/%25',
  '/de/%2fapi/example',
];

it('classifies plain and once-encoded backend aliases from the same route list as the pattern', () => {
  for (const { path, subtree } of BACKEND_ROUTES) {
    const encoded = path.replace(/[a-z_]/g, letter => `%${letter.charCodeAt(0).toString(16)}`);
    const upperEncoded = encoded.replace(/%[0-9a-f]{2}/g, bytes => bytes.toUpperCase());
    for (const alias of [path, encoded, upperEncoded]) {
      for (const suffix of ['', '?query=%', ...(subtree ? ['/example', '%2fexample'] : [])]) {
        const url = `${alias}${suffix}`;
        assert.equal(candidate.test(url), true, url);
        assert.equal(devProxyDecision(url), 'backend', url);
      }
    }
    assert.equal(devProxyDecision(`${path}extra`), 'website', path);
    if (!subtree) assert.equal(devProxyDecision(`${path}/extra`), 'website', path);
  }
  assert.equal(devProxyDecision('/%61pi/example?query=%E0%A4%A'), 'backend');
});

it('keeps encoded website paths local and rejects undecodable pathnames before routing', () => {
  for (const path of websitePaths) {
    assert.equal(candidate.test(path), true, path);
    assert.equal(devProxyDecision(path), 'website', path);
  }
  for (const path of ['/%E0%A4%A', '/de/%', '/api/%FF', '/%61pi/%C3']) {
    assert.equal(candidate.test(path), true, path);
    assert.equal(devProxyDecision(path), 'bad-request', path);
  }
  for (const path of ['/', '/de', '/de/unknown', '/de?query=%E0%A4%A']) {
    assert.equal(candidate.test(path), false, path);
    assert.equal(devProxyDecision(path), 'website', path);
  }
});

// Exercise the real bypass and streaming proxy without sockets or a running dev stack.
async function serve(url, observations) {
  const req = new PassThrough();
  req.url = url;
  req.method = 'GET';
  req.headers = {};
  const chunks = [];
  const res = new Writable({
    write(chunk, encoding, done) {
      chunks.push(String(chunk));
      done();
    },
  });
  res.writeHead = (status, headers) => {
    res.statusCode = status;
    res.headers = headers;
    res.headersSent = true;
    return res;
  };
  const finished = once(res, 'finish');
  req.end();
  const options = Object.entries(proxy).find(([pattern]) => new RegExp(pattern).test(url))?.[1];
  if (options) assert.equal(await options.bypass(req, res), url);
  if (!res.writableEnded) {
    observations.renders++;
    res.writeHead(404, {}).end('website 404');
  }
  await finished;
  return { status: res.statusCode, headers: res.headers, body: chunks.join('') };
}

it('returns website 404 or malformed 400 without any backend forward or malformed rendering', async t => {
  let forwards = 0;
  t.mock.method(http, 'request', () => {
    forwards++;
    throw new Error('Website paths must never reach the backend');
  });
  const observations = { renders: 0 };
  for (const path of websitePaths) {
    const response = await serve(path, observations);
    assert.equal(response.status, 404, path);
    assert.equal(response.body, 'website 404', path);
  }
  assert.equal(observations.renders, websitePaths.length);
  const malformed = await serve('/%E0%A4%A', observations);
  assert.equal(malformed.status, 400);
  assert.equal(malformed.headers['Cache-Control'], 'private, no-store');
  assert.equal(malformed.body, '');
  assert.equal(observations.renders, websitePaths.length);
  assert.equal(forwards, 0);
});

it('forwards each backend prefix and its encoded alias with the original request target', async t => {
  const seen = [];
  t.mock.method(http, 'request', (options, answer) => {
    seen.push(options.path);
    const upstream = new PassThrough();
    upstream.setTimeout = () => upstream;
    upstream.on('finish', () => {
      const response = new PassThrough();
      response.statusCode = 200;
      response.headers = {};
      answer(response);
      response.end('backend');
    });
    return upstream;
  });
  const observations = { renders: 0 };
  for (const { path, subtree } of BACKEND_ROUTES) {
    const encoded = path.replace(/[a-z_]/g, letter => `%${letter.charCodeAt(0).toString(16)}`);
    for (const alias of [path, encoded]) {
      const target = `${alias}${subtree ? '/example' : ''}?query=%25`;
      const previousForwards = seen.length;
      const result = await serve(target, observations);
      assert.equal(result.status, 200, target);
      assert.equal(result.body, 'backend', target);
      assert.equal(seen.length, previousForwards + 1, target);
      assert.equal(seen.at(-1), target);
    }
  }
  assert.equal(observations.renders, 0);
});

it('forwards a backend request once when the upstream returns an encoded website path to this proxy', async t => {
  let forwards = 0;
  const observations = { renders: 0 };
  t.mock.method(http, 'request', (options, answer) => {
    forwards++;
    assert.equal(forwards, 1, 'The returning website request must not be forwarded a second time');
    assert.equal(options.path, '/%61pi/example');
    const upstream = new PassThrough();
    upstream.setTimeout = () => upstream;
    upstream.on('finish', async () => {
      const returned = await serve('/de/%C3%BCber', observations);
      const response = new PassThrough();
      response.statusCode = returned.status;
      response.headers = {};
      answer(response);
      response.end(returned.body);
    });
    return upstream;
  });
  const result = await serve('/%61pi/example', observations);
  assert.equal(result.status, 404);
  assert.equal(result.body, 'website 404');
  assert.equal(forwards, 1);
  assert.equal(observations.renders, 1);
});
