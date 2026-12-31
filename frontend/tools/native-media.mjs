import { URL } from 'node:url';

import { proxyAdminApi } from './admin-api-proxy.mjs';

// Classification only: the backend validates the original, unmodified request target.
// Repeated decoding prevents encoded aliases from reaching the SSR or static fallback.
function mediaPath(url) {
  let path = (url ?? '').split('?')[0];
  for (let round = 0; round < 3; round++) {
    if (
      /^\/(?:media|_media|private|protected|public|var\/media|backend\/var\/media)(?:\/|$|%)/.test(
        path,
      ) ||
      /^\/api\/admin\/media(?:\/|$|%)/.test(path)
    )
      return path;
    try {
      const decoded = decodeURIComponent(path);
      if (decoded === path) break;
      path = decoded;
    } catch {
      break;
    }
  }
  return null;
}

/**
 * The trusted upstream for media. A Docker stack names a media-only listener (SSR_MEDIA_BASE_URL), because the SSR API
 * listener denies media on purpose; native runs use the API backend, which serves both.
 */
export function mediaUpstream(env) {
  const base = env['SSR_MEDIA_BASE_URL'] || env['SSR_API_BASE_URL'];
  return base ? new URL(base) : undefined;
}

/** Forward media to a configured backend; filesystem presence never authorizes delivery. */
export function serveNativeMedia(req, res, backend) {
  const path = mediaPath(req.url);
  if (path === null) return false;
  if (!backend) {
    res.writeHead(503, { 'Cache-Control': 'private, no-store' }).end();
    return true;
  }
  proxyAdminApi(req, res, backend, { publicMedia: !path.startsWith('/api/') });
  return true;
}
