import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type PageBlock } from '@basic/api';
import { type MediaAsset } from '@basic/api';
import { type APIRequestContext, expect } from '@playwright/test';

import { ROOT } from './native';
import { API, RUN, SITE_ORIGIN } from './real-admin';

/** One owned image, reusing the small landscape fixture; record ownership before any later operation can fail. */
export async function layoutShiftImage(
  client: APIRequestContext,
  owned: (id: string) => void,
  fixture: 'lake' | 'forest' = 'lake',
): Promise<string> {
  const headers = { Origin: SITE_ORIGIN };
  const uploaded = await client.post(API + '/api/admin/media', {
    headers: { ...headers, 'X-Requested-With': 'XMLHttpRequest' },
    multipart: {
      file: {
        name: 'layout-shift-' + RUN + '.png',
        mimeType: 'image/png',
        buffer: readFileSync(join(ROOT, 'frontend/e2e/fixtures/' + fixture + '.png')),
      },
    },
  });
  expect(uploaded.status(), await uploaded.text()).toBe(202);
  const id = ((await uploaded.json()) as MediaAsset).id;
  owned(id);
  const path = API + '/api/admin/media/' + id;
  const get = async (): Promise<MediaAsset> => {
    const response = await client.get(path);
    expect(response.status(), await response.text()).toBe(200);
    return (await response.json()) as MediaAsset;
  };
  await expect.poll(async () => (await get()).status, { timeout: 90_000 }).toBe('ready');
  const metadata = await client.patch(path, {
    headers: { ...headers, 'Content-Type': 'application/merge-patch+json' },
    data: { version: (await get()).version, alt: { en: 'Lake', de: 'See' } },
  });
  expect(metadata.status(), await metadata.text()).toBe(200);
  const media = (await metadata.json()) as MediaAsset;
  const released = await client.post(path + '/release', {
    headers,
    data: { version: media.version, released: true },
  });
  expect(released.status(), await released.text()).toBe(200);
  return id;
}

/** Lazy-first and eager-first orders exercise the same ordered claim with core and project chunks. */
export function layoutShiftPages(media: string): readonly {
  readonly label: string;
  readonly blocks?: readonly PageBlock[];
}[] {
  const block = (
    type: string,
    shared: Record<string, unknown>,
    text: Record<string, unknown>,
  ): PageBlock => ({
    type,
    version: 1,
    shared,
    translations: { en: text, de: text },
    omittedIn: [],
  });
  const text = block(
    'text',
    {},
    { body: '## Layout measurement\n\nContent before and after images.' },
  );
  const image = block('image', { media }, { alt: 'Lake' });
  const gallery = block(
    'gallery',
    { images: [{ media }, { media }] },
    {
      images: [{ alt: 'First view' }, { alt: 'Second view' }],
    },
  );
  const textImage = block('textImage', { media }, { body: 'Text beside the lake.', alt: 'Lake' });
  const cards = block(
    'x-demo',
    {},
    {
      heading: 'Image cards',
      intro: 'A lazy project block with an image.',
      cards: [{ title: 'Lake', photo: media }],
    },
  );
  return [
    { label: 'German managed page' },
    { label: 'Managed offer with images', blocks: [textImage, text, image] },
    { label: 'Managed company with images', blocks: [text, gallery, textImage] },
    { label: 'Managed products with images', blocks: [cards, image, text] },
  ];
}
