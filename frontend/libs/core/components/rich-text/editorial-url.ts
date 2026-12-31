/** Managed editorial URLs are HTTPS or a site path with one leading slash. */
export function safeEditorialUrl(value: string): boolean {
  if (
    /\s|\\/.test(value) ||
    Array.from(value).some(char => char <= '\u001f' || char === '\u007f')
  ) {
    return false;
  }

  return /^\/(?!\/)/.test(value) || /^https:\/\/.+/i.test(value);
}

/** Raw editorial images may use width or density descriptors, or omit the descriptor. */
export function safeEditorialSourceSet(value: string): boolean {
  if (value.length > 16384) return false;
  const candidates = value.split(',');
  if (candidates.length > 32) return false;
  return candidates.every(candidate => {
    const parts = /^(\S+)(?:\s+(?:[1-9]\d{0,4}w|(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)x))?$/.exec(
      candidate.trim(),
    );
    if (parts?.[1] === undefined) return false;
    return safeEditorialUrl(parts[1]);
  });
}
