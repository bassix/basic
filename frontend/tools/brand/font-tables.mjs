// Reads which tables a WOFF2 file holds (https://www.w3.org/TR/WOFF2/#table_dir_format) without unpacking it.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const FVAR = 47;
const OWN_TAG = 63;
const TRANSFORMED_BY_DEFAULT = new Set([10, 11]); // glyf and loca

/** Whether the file is variable (`fvar`) and whether it describes its axes (`STAT`). */
function readWoff2(bytes) {
  const found = { variable: false, described: false };
  let at = 48;

  if (bytes.length < at || bytes.toString('latin1', 0, 4) !== 'wOF2') return found;

  const skipNumber = () => {
    while (bytes[at++] & 0x80);
  };

  for (let left = bytes.readUInt16BE(12); left > 0 && at < bytes.length; left--) {
    const flags = bytes[at++];
    const known = flags & 0x3f;
    let tag = '';

    if (known === OWN_TAG) {
      tag = bytes.toString('latin1', at, at + 4);
      at += 4;
    }
    found.variable ||= known === FVAR || tag === 'fvar';
    found.described ||= tag === 'STAT';
    skipNumber(); // length

    const version = flags >> 6;
    const plain = TRANSFORMED_BY_DEFAULT.has(known) ? 3 : 0;
    if (version !== plain) skipNumber(); // transformed length
  }

  return found;
}

/**
 * The variable WOFF2 files below `fontsRoot` without the table STAT. WebKit takes such a file for the old Apple format
 * and draws every weight thin in Safari, on iPhone and iPad; Chromium shows nothing of it (#3065).
 */
export function variableFontsWithoutStat(fontsRoot) {
  if (!existsSync(fontsRoot)) return [];

  return readdirSync(fontsRoot, { recursive: true })
    .filter(name => /\.woff2$/i.test(name))
    .map(name => join(fontsRoot, name))
    .filter(path => {
      const { variable, described } = readWoff2(readFileSync(path));
      return variable && !described;
    })
    .sort();
}
