/// <reference types="node" />
import { randomBytes } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

function chunk(kind: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(kind), data]);
  const result = Buffer.alloc(body.length + 8);
  result.writeUInt32BE(data.length);
  body.copy(result, 4);
  result.writeUInt32BE(crc32(body), result.length - 4);
  return result;
}

/** A compact, valid RGB PNG with fresh pixels for each upload, including journey retries. */
export function uniqueMediaImage(width = 320, height = 180): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  // Zero-filled scanlines use filter 0 and black pixels. Only the first pixels carry upload uniqueness;
  // repeating an entire random row makes wide fixtures unnecessarily expensive to compress and upload.
  const pixels = Buffer.alloc((width * 3 + 1) * height);
  randomBytes(Math.min(width, 16) * 3).copy(pixels, 1);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
