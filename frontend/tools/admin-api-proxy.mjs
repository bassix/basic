import http from 'node:http';
import https from 'node:https';

// Connection and offload headers describe one hop or an internal server capability.
// Never let client X-Sendfile-Type / X-Accel-Mapping activate file delivery.
function headersForHop(headers) {
  const result = { ...headers };
  const connectionHeaders = String(headers.connection ?? '')
    .toLowerCase()
    .split(',');
  for (const name of [
    ...connectionHeaders.map(name => name.trim()),
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
    ...Object.keys(result).filter(name => /^(?:x-sendfile|x-accel-)/i.test(name)),
  ])
    delete result[name];
  return result;
}

/** Forward the original URL, Origin and body to the fixed backend, never a client-selected origin. */
export function proxyAdminApi(incoming, outgoing, backend, { publicMedia = false } = {}) {
  if (
    !backend ||
    !['http:', 'https:'].includes(backend.protocol) ||
    backend.username ||
    backend.password
  ) {
    outgoing.writeHead(503, { 'Cache-Control': 'private, no-store' }).end();
    return;
  }
  const headers = headersForHop(incoming.headers);
  if (publicMedia) {
    delete headers.cookie;
    delete headers.authorization;
  }
  const upstream = (backend.protocol === 'https:' ? https : http).request(
    {
      protocol: backend.protocol,
      hostname: backend.hostname,
      port: backend.port,
      path: incoming.url,
      method: incoming.method,
      // Native Symfony servers can close idle connections independently of the frontend.
      agent: false,
      headers: { ...headers, connection: 'close' },
    },
    answer => {
      // The client was answered (error path) or left while the upstream answer was already in flight.
      if (outgoing.headersSent || outgoing.destroyed) {
        answer.destroy();
        return;
      }
      const responseHeaders = headersForHop(answer.headers);
      if (publicMedia) delete responseHeaders['set-cookie'];
      if ((answer.statusCode ?? 502) >= 400) responseHeaders['cache-control'] = 'private, no-store';
      outgoing.writeHead(answer.statusCode ?? 502, responseHeaders);
      answer.on('error', () => outgoing.destroy());
      answer.pipe(outgoing);
    },
  );

  upstream.on('error', () => {
    if (outgoing.headersSent) outgoing.destroy();
    else outgoing.writeHead(502, { 'Cache-Control': 'private, no-store' }).end();
  });
  upstream.setTimeout(30_000, () => upstream.destroy());
  incoming.on('aborted', () => upstream.destroy());
  outgoing.on('close', () => upstream.destroy());
  incoming.pipe(upstream);
}
