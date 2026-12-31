import { URL } from 'node:url';

import { proxyAdminApi } from './tools/admin-api-proxy.mjs';
import { DEV_PROXY_PATTERN, devProxyDecision } from './tools/dev-proxy-routing.mjs';
import { serveNativeMedia } from './tools/native-media.mjs';

// Native development targets Symfony; Docker sets the same variable to nginx.
const target = process.env['ADMIN_API_PROXY_TARGET'] ?? 'http://127.0.0.1:10201';
const backend = new URL(target);

// Encoded backend aliases must reach the backend too, never Vite's index fallback.
// The no-JS contact adapter remains a backend route with the same Origin policy.
export default {
  [DEV_PROXY_PATTERN]: {
    target,
    changeOrigin: false,
    async bypass(req, res) {
      const decision = devProxyDecision(req.url);
      if (decision === 'website') return req.url;
      if (decision === 'bad-request') {
        if (!res) return false;
        res.writeHead(400, { 'Cache-Control': 'private, no-store' }).end();
        return req.url;
      }
      if (!res) return undefined;
      await new Promise(resolve => {
        res.once('finish', resolve);
        res.once('close', resolve);
        if (!serveNativeMedia(req, res, backend)) proxyAdminApi(req, res, backend);
      });
      return req.url;
    },
  },
};
