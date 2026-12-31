/**
 * True when a request path names an `.html` or `.htm` file after percent-decoding, however often it is encoded
 * (`/index.csr%2Ehtml`, `/index.csr.htm%6C`, `/index.csr%252Ehtml`), in any case. The static file handler decodes
 * the path before it looks at the disk, so the check must decode too. A path that does not decode counts as a match
 * (the static handler would refuse it anyway), so it never reaches a file.
 */
export function isHtmlFile(path: string): boolean {
  let current = path;

  for (let round = 0; round < 4; round++) {
    if (/\.html?$/i.test(current)) {
      return true;
    }

    let decoded: string;

    try {
      decoded = decodeURIComponent(current);
    } catch {
      return true;
    }

    if (decoded === current) {
      return false;
    }

    current = decoded;
  }

  return true;
}
