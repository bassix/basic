import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import http from 'node:http';
import { Duplex, PassThrough } from 'node:stream';
import { it, mock } from 'node:test';
import { URL } from 'node:url';

import { proxyAdminApi } from './admin-api-proxy.mjs';

// Real HTTP parsers and agents over paired streams: no ports, backend, build or browser required.
function transport(server, keepAlive) {
  const agent = new http.Agent({ keepAlive });
  const sockets = [];
  agent.createConnection = () => {
    const forward = new PassThrough();
    const backward = new PassThrough();
    const client = Duplex.from({ readable: backward, writable: forward });
    const peer = Duplex.from({ readable: forward, writable: backward });
    for (const socket of [client, peer]) {
      for (const method of ['setTimeout', 'setNoDelay', 'setKeepAlive', 'ref', 'unref']) {
        socket[method] = () => socket;
      }
      sockets.push(socket);
    }
    server.emit('connection', peer);
    return client;
  };
  return {
    agent,
    close: () => {
      agent.destroy();
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}

it('proxies keep-alive API reads after PATCH and media routing without sharing backend sockets', {
  timeout: 5000,
}, async t => {
  const requests = [];
  const backend = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
      body,
      socket: req.socket,
    });
    // Close-delimited native responses must finish independently of the frontend's keep-alive connection.
    res.useChunkedEncodingByDefault = false;
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Set-Cookie': ['session=fixture; HttpOnly'],
    });
    res.end(JSON.stringify({ saved: true }));
  });
  const isolated = transport(backend, false);
  const pooled = transport(backend, true);
  const originalRequest = http.request;
  const calls = [];
  mock.method(http, 'request', (options, callback) => {
    calls.push(options);
    return originalRequest(
      { ...options, agent: options.agent === false ? isolated.agent : pooled.agent },
      callback,
    );
  });
  const frontend = http.createServer((req, res) => {
    proxyAdminApi(req, res, new URL('http://backend.invalid'));
  });
  const browser = transport(frontend, true);
  t.after(() => {
    mock.restoreAll();
    browser.close();
    isolated.close();
    pooled.close();
  });
  const send = async (path, method = 'GET', body = '') => {
    const req = originalRequest({
      host: 'admin.invalid',
      path,
      method,
      agent: browser.agent,
      headers: {
        connection: 'keep-alive, x-hop-only',
        'keep-alive': 'timeout=60',
        'x-hop-only': 'private-hop',
        cookie: 'session=fixture',
        origin: 'http://admin.invalid',
        ...(body
          ? {
              'content-type': 'application/merge-patch+json',
              'content-length': Buffer.byteLength(body),
            }
          : {}),
        'accept-encoding': 'gzip,deflate,br',
      },
    });
    req.end(body);
    const [res] = await once(req, 'response');
    let result = '';
    for await (const chunk of res) result += chunk;
    return { status: res.statusCode, headers: res.headers, body: result };
  };

  const admin = new URL('http://admin.invalid/admin/');
  const asset = new URL('../api/admin/media/fixture', admin).pathname;
  for (const [path, method, body] of [
    [asset, 'PATCH', '{"title":"Lake","alt":"Horizon"}'],
    ['/api/admin/media?folder=fixture', 'GET', ''],
    ['/api/admin/media-folders', 'GET', ''],
    [asset, 'GET', ''], // The detail-panel read that hung, then the cleanup read.
    [asset, 'GET', ''],
  ]) {
    const res = await send(path, method, body);
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(res.body), { saved: true });
    assert.deepEqual(res.headers['set-cookie'], ['session=fixture; HttpOnly']);
    assert.equal(res.headers.connection, 'keep-alive');
  }
  assert.equal(requests.length, 5);
  assert.equal(new Set(requests.map(req => req.socket)).size, 5);
  assert.equal(requests[0].body, '{"title":"Lake","alt":"Horizon"}');
  assert.deepEqual(
    requests.map(req => req.url),
    [asset, '/api/admin/media?folder=fixture', '/api/admin/media-folders', asset, asset],
  );
  for (const [i, req] of requests.entries()) {
    assert.equal(calls[i].agent, false);
    assert.equal(req.headers.connection, 'close');
    assert.equal(req.headers['keep-alive'], undefined);
    assert.equal(req.headers['x-hop-only'], undefined);
    assert.equal(req.headers.cookie, 'session=fixture');
    assert.equal(req.headers.origin, 'http://admin.invalid');
  }
});
