import { crc32, inflateSync } from 'node:zlib';

import { uniqueMediaImage } from '../../../e2e/helpers/media-image';

it.each([
  [320, 180],
  [336, 180],
  [352, 180],
  [368, 180],
  [2400, 800],
])('creates distinct PNG pixels at %i × %i for every upload', (width, height) => {
  const first = uniqueMediaImage(width, height);
  const second = uniqueMediaImage(width, height);
  expect(first.length).toBeLessThan(10_000);
  expect(second.length).toBeLessThan(10_000);
  expect(first.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect([first.readUInt32BE(16), first.readUInt32BE(20)]).toEqual([width, height]);
  expect([...first.subarray(24, 29)]).toEqual([8, 2, 0, 0, 0]);
  const pixels = (bytes: Buffer): Buffer =>
    inflateSync(bytes.subarray(41, 41 + bytes.readUInt32BE(33)));
  const decoded = pixels(first);
  expect(decoded.length).toBe((width * 3 + 1) * height);
  expect(decoded.equals(pixels(second))).toBe(false);
  const background = decoded.subarray(1 + Math.min(width, 16) * 3);
  expect(background.equals(Buffer.alloc(background.length))).toBe(true);
  for (let y = 0; y < height; y++) expect(decoded[y * (width * 3 + 1)]).toBe(0);
  expect(first.subarray(-12).toString('hex')).toBe('0000000049454e44ae426082');
  // Parse complete chunks: a PNG signature and inflated pixels alone do not guarantee a decoder accepts the file.
  for (const bytes of [first, second]) {
    let offset = 8;
    const kinds: string[] = [];
    while (offset < bytes.length) {
      const length = bytes.readUInt32BE(offset);
      const end = offset + 8 + length;
      kinds.push(bytes.toString('ascii', offset + 4, offset + 8));
      expect(bytes.readUInt32BE(end)).toBe(crc32(bytes.subarray(offset + 4, end)));
      offset = end + 4;
    }
    expect(offset).toBe(bytes.length);
    expect(kinds).toEqual(['IHDR', 'IDAT', 'IEND']);
  }
});

it('uses the default dimensions with fully decodable scanlines', () => {
  const image = uniqueMediaImage();
  expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([320, 180]);
  expect(inflateSync(image.subarray(41, 41 + image.readUInt32BE(33))).length).toBe(961 * 180);
});
