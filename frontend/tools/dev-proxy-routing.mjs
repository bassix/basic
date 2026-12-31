// Only these backend routes may leave the development server. Keep matching and classification together.
export const BACKEND_ROUTES = [
  { path: '/api', subtree: true },
  { path: '/media', subtree: true },
  { path: '/_media', subtree: true },
  { path: '/private', subtree: true },
  { path: '/protected', subtree: true },
  { path: '/public', subtree: true },
  { path: '/var/media', subtree: true },
  { path: '/backend/var/media', subtree: true },
  { path: '/contact', subtree: false },
  { path: '/contact/thanks', subtree: false },
  { path: '/sitemap.xml', subtree: false },
  { path: '/robots.txt', subtree: false },
];

const backendPattern = BACKEND_ROUTES.map(({ path, subtree }) => {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return `${escaped}${subtree ? '(?:/|$)' : '$'}`;
}).join('|');
const backendPath = new RegExp(`^(?:${backendPattern})`);

// Percent paths enter bypass for classification, not automatic forwarding. Ignore query strings.
export const DEV_PROXY_PATTERN = `^(?:${backendPattern.replaceAll('$', '(?:\\?|$)')}|/[^?]*%)`;

/** Decode the pathname once; forward the original request target only for a backend route. */
export function devProxyDecision(url) {
  let path;
  try {
    path = decodeURIComponent((url ?? '').split('?')[0]);
  } catch {
    return 'bad-request';
  }
  return backendPath.test(path) ? 'backend' : 'website';
}
