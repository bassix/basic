import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { URL } from 'node:url';

import { mediaUpstream, serveNativeMedia } from './native-media.mjs';

const path = `/media/12345678-1234-1234-1234-123456789abc/v1-${'a'.repeat(64)}/160.webp`;
const privatePath = path.replace('/media/', '/api/admin/media/').replace('/v1-', '/preview/v1-');
const bytes = Buffer.from('synthetic WebP bytes');

async function listen(server, t) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return new URL(`http://127.0.0.1:${server.address().port}`);
}
function request(server, target, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: server.hostname, port: server.port, path: target, headers, method, agent: false },
      async res => {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

it('forwards public/private HEAD, Range and validators to a fixed backend, with no offload or session bypass', async t => {
  const seen = [];
  let released = false;
  const backend = await listen(
    http.createServer((req, res) => {
      seen.push({ url: req.url, method: req.method, headers: req.headers });
      const privateRequest = req.url === privatePath;
      if (privateRequest ? req.headers.cookie !== 'session=fixture' : !released) {
        res.writeHead(privateRequest ? 403 : 404, { 'Cache-Control': 'immutable' }).end();
        return;
      }
      const headers = {
        'Content-Type': 'image/webp',
        ETag: '"released-1"',
        'Cache-Control': privateRequest ? 'private, no-store' : 'public, no-cache, must-revalidate',
        'X-Accel-Redirect': '/private-canary',
        'X-Sendfile': '/private-canary',
      };
      if (req.headers['if-none-match'] === '"released-1"') res.writeHead(304, headers).end();
      else if (req.headers.range === 'bytes=0-3') {
        res.writeHead(206, {
          ...headers,
          'Content-Range': `bytes 0-3/${bytes.length}`,
          'Content-Length': 4,
        });
        res.end(req.method === 'HEAD' ? undefined : bytes.subarray(0, 4));
      } else {
        res.writeHead(200, { ...headers, 'Content-Length': bytes.length });
        res.end(req.method === 'HEAD' ? undefined : bytes);
      }
    }),
    t,
  );
  const frontend = await listen(
    http.createServer((req, res) => {
      if (!serveNativeMedia(req, res, backend)) res.writeHead(418).end('unrelated');
    }),
    t,
  );
  const forged = {
    cookie: 'session=fixture',
    authorization: 'fixture',
    'x-sendfile-type': 'X-Accel-Redirect',
    'x-accel-mapping': '/=/',
    'x-accel-redirect': '/private-canary',
    connection: 'close, x-hop-only',
    'x-hop-only': 'discard',
    range: 'bytes=0-3',
    'if-range': '"released-1"',
    'if-modified-since': 'Tue, 01 Jan 2030 00:00:00 GMT',
  };
  for (const method of ['GET', 'HEAD']) {
    const denied = await request(frontend, path, forged, method);
    assert.equal(denied.status, 404);
    assert.equal(denied.headers['cache-control'], 'private, no-store');
    assert.equal(denied.body.length, 0);
    assert.equal(denied.headers['content-range'], undefined);
  }
  released = true;
  const partial = await request(frontend, path, forged);
  assert.equal(partial.status, 206);
  assert.deepEqual(partial.body, bytes.subarray(0, 4));
  assert.equal(partial.headers['content-range'], `bytes 0-3/${bytes.length}`);
  assert.equal(partial.headers['cache-control'], 'public, no-cache, must-revalidate');
  assert.equal(partial.headers['x-accel-redirect'], undefined);
  assert.equal(partial.headers['x-sendfile'], undefined);
  assert.equal((await request(frontend, path, {}, 'HEAD')).body.length, 0);
  assert.equal((await request(frontend, path, { 'if-none-match': '"released-1"' })).status, 304);
  assert.equal((await request(frontend, privatePath)).status, 403);
  const preview = await request(frontend, privatePath, forged);
  assert.equal(preview.status, 206);
  assert.equal(preview.headers['cache-control'], 'private, no-store');
  assert.equal(seen.at(-1).headers.cookie, 'session=fixture');
  for (const req of seen) {
    assert.equal(req.headers['x-sendfile-type'], undefined);
    assert.equal(req.headers['x-accel-mapping'], undefined);
    assert.equal(req.headers['x-hop-only'], undefined);
    if (req.url === path) {
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.headers.authorization, undefined);
    }
  }
  assert.equal(seen[0].headers.range, 'bytes=0-3');
  assert.equal(seen[0].headers['if-range'], '"released-1"');
  assert.equal(seen[0].headers['if-modified-since'], forged['if-modified-since']);
  released = false;
  assert.equal((await request(frontend, path, { 'if-none-match': '"released-1"' })).status, 404);
});

it('forwards a named address and passes the redirect of an old one through without following it', async t => {
  const named = path.replace('/160.webp', '/team-2024-160.webp');
  const seen = [];
  const cache = 'public, no-cache, must-revalidate';
  const backend = await listen(
    http.createServer((req, res) => {
      seen.push(req.url);
      if (req.url === named)
        res.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': cache }).end(bytes);
      else res.writeHead(301, { Location: named, 'Cache-Control': cache }).end();
    }),
    t,
  );
  const frontend = await listen(
    http.createServer((req, res) => {
      if (!serveNativeMedia(req, res, backend)) res.writeHead(418).end('unrelated');
    }),
    t,
  );
  for (const method of ['GET', 'HEAD']) {
    const moved = await request(frontend, path, { 'if-none-match': '"released-1"' }, method);
    assert.equal(moved.status, 301);
    assert.equal(moved.headers.location, named);
    assert.equal(moved.headers['cache-control'], cache);
    assert.equal(moved.body.length, 0);
  }
  const current = await request(frontend, named);
  assert.equal(current.status, 200);
  assert.deepEqual(current.body, bytes);
  assert.deepEqual(seen, [path, path, named]);
});

it('denies all media origins without a backend and never serves leftover local files or SSR HTML', async t => {
  const fixture = mkdtempSync(join(tmpdir(), 'media-848-'));
  const previous = process.env['NATIVE_MEDIA_ROOT'];
  process.env['NATIVE_MEDIA_ROOT'] = fixture;
  mkdirSync(join(fixture, path, '..'), { recursive: true });
  writeFileSync(join(fixture, path), 'private leftover canary');
  t.after(() => {
    rmSync(fixture, { recursive: true, force: true });
    if (previous === undefined) delete process.env['NATIVE_MEDIA_ROOT'];
    else process.env['NATIVE_MEDIA_ROOT'] = previous;
  });
  const frontend = await listen(
    http.createServer((req, res) => {
      if (!serveNativeMedia(req, res)) res.writeHead(418).end('SSR fallback');
    }),
    t,
  );
  for (const target of [
    path,
    '/media',
    '/media/',
    '/media/../original',
    '/media/%2e%2e/original',
    '/media/%252e%252e/original',
    '/private/fixture/original',
    '/protected/fixture',
    '/var/media/private/fixture',
    '/%6dedia/original',
    '/%256dedia/original',
    '/_media/protected/original',
    '/%5fmedia/protected/original',
    privatePath,
    '/api/admin/media/fixture/original',
  ]) {
    const res = await request(frontend, target);
    assert.equal(res.status, 503, target);
    assert.equal(res.headers['cache-control'], 'private, no-store');
    assert.equal(res.body.length, 0);
  }
  assert.equal((await request(frontend, '/en')).status, 418);
});

it('Vite uses the same streamed proxy even with a legacy media root and fails closed on backend outage', async t => {
  const seen = [];
  const backendServer = http.createServer((req, res) => {
    seen.push(req.url);
    res.writeHead(404, { 'Cache-Control': 'private, no-store' }).end();
  });
  const backend = await listen(backendServer, t);
  const previous = process.env['ADMIN_API_PROXY_TARGET'];
  process.env['ADMIN_API_PROXY_TARGET'] = backend.href;
  const { default: config } = await import(`../proxy.conf.mjs?proxy-848=${backend.port}`);
  t.after(() => {
    if (previous === undefined) delete process.env['ADMIN_API_PROXY_TARGET'];
    else process.env['ADMIN_API_PROXY_TARGET'] = previous;
  });
  const frontend = await listen(
    http.createServer((req, res) => {
      const match = Object.entries(config).find(([expression]) =>
        new RegExp(expression).test(req.url),
      );
      if (match) void match[1].bypass(req, res);
      else res.writeHead(418).end('Vite fallback');
    }),
    t,
  );
  for (const target of [
    path,
    privatePath,
    '/_media/private/original',
    '/%6dedia/original',
    '/m%65dia/original',
    '/private/fixture/original',
  ]) {
    const res = await request(frontend, target);
    assert.equal(res.status, 404);
    assert.equal(res.headers['cache-control'], 'private, no-store');
    assert.equal(res.body.length, 0);
  }
  assert.deepEqual(seen, [
    path,
    privatePath,
    '/_media/private/original',
    '/%6dedia/original',
    '/m%65dia/original',
    '/private/fixture/original',
  ]);
  await new Promise(resolve => backendServer.close(resolve));
  const unavailable = await request(frontend, path);
  assert.equal(unavailable.status, 502);
  assert.equal(unavailable.headers['cache-control'], 'private, no-store');
  assert.equal(unavailable.body.length, 0);
});

it('direct SSR delivers released media through the media upstream while the API upstream keeps denying it', async t => {
  const apiSeen = [];
  const mediaSeen = [];
  // Mirrors docker/nginx/ssr-api.inc (denies media) and ssr-media.inc (serves /media/ only, 404 otherwise).
  const api = await listen(
    http.createServer((req, res) => {
      apiSeen.push(req.url);
      res.writeHead(404, { 'Cache-Control': 'private, no-store' }).end();
    }),
    t,
  );
  const media = await listen(
    http.createServer((req, res) => {
      mediaSeen.push(req.url);
      if (!req.url.startsWith('/media/')) {
        res.writeHead(404, { 'Cache-Control': 'private, no-store' }).end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'image/webp',
        'Cache-Control': 'public, no-cache, must-revalidate',
        ETag: '"released-1"',
      });
      res.end(req.method === 'HEAD' ? undefined : bytes);
    }),
    t,
  );
  const upstream = mediaUpstream({ SSR_API_BASE_URL: api.href, SSR_MEDIA_BASE_URL: media.href });
  const frontend = await listen(
    http.createServer((req, res) => {
      if (!serveNativeMedia(req, res, upstream)) res.writeHead(418).end('SSR fallback');
    }),
    t,
  );
  const served = await request(frontend, path);
  assert.equal(served.status, 200);
  assert.deepEqual(served.body, bytes);
  assert.equal(served.headers['cache-control'], 'public, no-cache, must-revalidate');
  assert.equal((await request(frontend, path, {}, 'HEAD')).body.length, 0);
  // admin/private routes and original paths still deny anonymously, and never fall back to the API upstream
  for (const target of [
    privatePath,
    '/api/admin/media/fixture/original',
    '/_media/protected/original',
    '/private/fixture/original',
    '/%6dedia/original',
  ]) {
    const denied = await request(frontend, target);
    assert.equal(denied.status, 404, target);
    assert.equal(denied.headers['cache-control'], 'private, no-store');
  }
  assert.deepEqual(apiSeen, []);
  assert.equal(mediaSeen.length, 7);
});

it('picks the media upstream, falls back to the API backend and stays closed when neither is set', () => {
  assert.equal(
    mediaUpstream({ SSR_API_BASE_URL: 'http://api:1', SSR_MEDIA_BASE_URL: 'http://media:2' }).host,
    'media:2',
  );
  assert.equal(mediaUpstream({ SSR_API_BASE_URL: 'http://api:1' }).host, 'api:1');
  assert.equal(
    mediaUpstream({ SSR_API_BASE_URL: 'http://api:1', SSR_MEDIA_BASE_URL: '' }).host,
    'api:1',
  );
  assert.equal(mediaUpstream({}), undefined);
});
