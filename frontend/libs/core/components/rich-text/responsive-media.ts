import { DARK_SCHEME_QUERY } from '../theme-toggle/scheme';

import { safeEditorialUrl } from './editorial-url';

const MIME_TYPES = new Set(['image/avif', 'image/webp', 'image/jpeg', 'image/png']);
// Retain published legacy sizes and the exact automatic sizes emitted for new lazy images.
const SIZES = new Set([
  '(min-width: 48rem) 22.5rem, 100vw',
  '(min-width: 48rem) 45rem, 100vw',
  'auto, (min-width: 48rem) 22.5rem, 100vw',
  'auto, (min-width: 48rem) 45rem, 100vw',
]);

/** Generated blog images always identify candidates by their width. */
function safeSourceSet(value: string): boolean {
  if (value.length > 16384) return false;
  const candidates = value.split(',');
  if (candidates.length > 32) return false;
  return candidates.every(candidate => {
    const parts = /^(\S+)\s+[1-9]\d{0,4}w$/.exec(candidate.trim());
    if (parts?.[1] === undefined) return false;
    return safeEditorialUrl(parts[1]);
  });
}

/** Only the opt-in blog RichText policy may keep these generated media elements. */
export function responsiveMediaElement(tag: string): boolean {
  return tag === 'picture' || tag === 'source';
}

/** Undefined delegates to the existing generic policy; this adds no event handlers, styles or new URL protocols. */
export function responsiveMediaAttribute(
  tag: string,
  name: string,
  value: string,
): boolean | undefined {
  if (tag === 'source' && name === 'type') return MIME_TYPES.has(value);
  if (tag === 'source' && name === 'media') return value === DARK_SCHEME_QUERY;
  if (tag === 'img' || tag === 'source') {
    if (name === 'srcset') return safeSourceSet(value);
    if (name === 'sizes') return SIZES.has(value);
  }
  if (tag === 'img' && name === 'loading') return value === 'lazy';
  if (tag === 'img' && name === 'decoding') return value === 'async';
  return undefined;
}
