import { type MediaAsset } from '@basic/api';

import {
  bodyGalleries,
  bodyGalleryBlock,
  bodyImageBlock,
  bodyImageDraft,
  insertBodyBlock,
  insertBodyText,
  replaceBodyGallery,
} from './body-blocks';

const asset: MediaAsset = {
  id: '019abaaa-0000-7000-8000-000000000001',
  kind: 'image',
  key: null,
  status: 'ready',
  releaseState: 'protected',
  releaseRevision: 0,
  publicUrl: null,
  originalUrl: '/api/admin/media/fixture/original',
  width: 1200,
  height: 800,
  variants: [],
  title: { en: 'An internal working title' },
  alt: { en: 'The library alternative', fr: 'Une alternative' },
  version: 1,
};

function data(block: string | null): object {
  if (block === null) throw new Error('Expected a valid media block');
  return JSON.parse(block.split('\n')[1] ?? '') as object;
}

describe('blog body image blocks', () => {
  it('serializes only the optional dark UUID and preserves it when a gallery is edited', () => {
    const darkId = '019ABAAA-0000-7000-8000-000000000002';
    const draft = { ...bodyImageDraft(asset, 'en'), darkId };
    expect(data(bodyImageBlock(draft))).toEqual({
      id: asset.id,
      align: 'full',
      darkId: darkId.toLowerCase(),
    });
    const block = bodyGalleryBlock([draft]);
    const gallery = bodyGalleries(block ?? '')[0];
    expect(gallery?.items[0]?.darkId).toBe(darkId.toLowerCase());
    expect(bodyGalleryBlock(gallery?.items ?? [])).toBe(block);
    for (const invalid of ['', 'https://example.org/image', 'javascript:alert(1)']) {
      expect(bodyImageBlock({ ...draft, darkId: invalid })).toBeNull();
      expect(
        bodyGalleries(
          `\`\`\`bx-gallery\n${JSON.stringify({ items: [{ id: asset.id, darkId: invalid }] })}\n\`\`\``,
        ),
      ).toEqual([]);
    }
  });

  it('prefills only the selected locale alt and keeps unchanged metadata live', () => {
    const draft = bodyImageDraft(asset, 'fr');
    expect(draft.alt).toBe('Une alternative');
    expect(draft.caption).toBe('');
    expect(data(bodyImageBlock(draft))).toEqual({ id: asset.id, align: 'full' });
    expect(bodyImageDraft(asset, 'de').alt).toBe('');
    expect(bodyImageBlock(draft)).not.toContain('An internal working title');
  });

  it('serializes an explicit alt override, caption, alignment and HTTPS link as JSON', () => {
    const draft = bodyImageDraft(asset, 'en');
    expect(
      data(
        bodyImageBlock({
          ...draft,
          alt: 'A local alternative',
          caption: 'An explicit "caption" with ``` and <text>',
          align: 'right',
          link: 'HTTPS://example.org/story',
        }),
      ),
    ).toEqual({
      id: asset.id,
      align: 'right',
      alt: 'A local alternative',
      caption: 'An explicit "caption" with ``` and <text>',
      link: 'https://example.org/story',
    });
    expect(data(bodyImageBlock({ ...draft, alt: '' }))).toEqual({
      id: asset.id,
      align: 'full',
      alt: '',
    });
  });

  it.each([
    [{ en: 'Media title' }, 'photo.png'],
    [{ en: '  ' }, 'summer_trip.final-photo.png'],
  ])(
    'copies neither a title nor the words of a file name for a selection without a library alt: %s',
    (title, filename) => {
      const draft = bodyImageDraft({ ...asset, title, filename, alt: {} }, 'en');
      expect(draft.alt).toBe('');
      expect(data(bodyImageBlock(draft))).toEqual({ id: asset.id, align: 'full' });
    },
  );

  it.each([
    'javascript:alert(1)',
    'data:image/png;base64,a',
    'http://example.org',
    '/relative',
    'broken',
  ])('refuses an unsafe or incomplete optional link: %s', link =>
    expect(bodyImageBlock({ ...bodyImageDraft(asset, 'en'), link })).toBeNull(),
  );

  it('bounds options to the server contract and refuses control characters', () => {
    const draft = bodyImageDraft(asset, 'en');
    expect(bodyImageBlock({ ...draft, alt: 'a'.repeat(1001) })).toBeNull();
    expect(bodyImageBlock({ ...draft, caption: 'a'.repeat(2001) })).toBeNull();
    expect(bodyImageBlock({ ...draft, caption: 'A\nnew line' })).toBeNull();
    expect(bodyImageBlock({ ...draft, id: 'unknown' })).toBeNull();
    expect(bodyImageBlock({ ...draft, alt: '😀'.repeat(1000) })).not.toBeNull();
  });
});

describe('blog body insertion', () => {
  it('keeps a link behind an exclamation mark from becoming an image', () => {
    const link = '[List](media:x)';
    expect(insertBodyText('Look!', 5, 5, link)).toEqual({ source: `Look! ${link}`, caret: 21 });
    expect(insertBodyText('Look! here', 6, 10, link).source).toBe(`Look! ${link}`);
    expect(insertBodyText('Look!', 5, 5, 'plain').source).toBe('Look!plain');
  });

  it.each([
    ['', 0, 'BLOCK\n\n', 7],
    ['BeforeAfter', 6, 'Before\n\nBLOCK\n\nAfter', 15],
    ['Before\nAfter', 7, 'Before\n\nBLOCK\n\nAfter', 15],
    ['Before\n\nAfter', 8, 'Before\n\nBLOCK\n\nAfter', 15],
    ['😀tail', 2, '😀\n\nBLOCK\n\ntail', 11],
    ['Text', 99, 'Text\n\nBLOCK\n\n', 13],
  ])('preserves surrounding source at the captured caret: %s', (source, caret, expected, next) => {
    expect(insertBodyBlock(String(source), Number(caret), 'BLOCK')).toEqual({
      source: expected,
      caret: next,
    });
  });

  it.each([
    { source: 'Text', caret: -3, expected: 'BLOCK\n\nText', next: 7 },
    { source: 'Text', caret: 1.9, expected: 'T\n\nBLOCK\n\next', next: 10 },
    { source: 'Text', caret: Number.NaN, expected: 'Text\n\nBLOCK\n\n', next: 13 },
    { source: 'Text', caret: Number.POSITIVE_INFINITY, expected: 'Text\n\nBLOCK\n\n', next: 13 },
    { source: 'Text', caret: Number.NEGATIVE_INFINITY, expected: 'Text\n\nBLOCK\n\n', next: 13 },
    {
      source: 'Before\n\n\nAfter',
      caret: 9,
      expected: 'Before\n\n\nBLOCK\n\nAfter',
      next: 16,
    },
  ])(
    'normalizes an unusual caret and preserves surrounding source: $caret',
    ({ source, caret, expected, next }) => {
      expect(insertBodyBlock(source, caret, 'BLOCK')).toEqual({ source: expected, caret: next });
    },
  );
});

describe('positive gallery blocks', () => {
  const first = {
    id: '019abaaa-0000-7000-8000-000000000001',
    alt: 'Library alt',
    libraryAlt: 'Library alt',
    caption: '',
    align: 'full' as const,
    link: '',
  };
  it('retains selection order, live alt inheritance and explicit overrides without copying library captions', () => {
    const block = bodyGalleryBlock([
      first,
      {
        ...first,
        id: '019abaaa-0000-7000-8000-000000000002',
        alt: '',
        caption: 'Explicit caption',
        link: 'https://example.org/second',
      },
    ]);
    expect(block).toBe(
      '```bx-gallery\n' +
        JSON.stringify({
          items: [
            { id: first.id, align: 'full' },
            {
              id: '019abaaa-0000-7000-8000-000000000002',
              align: 'full',
              alt: '',
              caption: 'Explicit caption',
              link: 'https://example.org/second',
            },
          ],
        }) +
        '\n```',
    );
  });
  it('bounds the gallery and refuses one invalid placement without partial insertion', () => {
    expect(bodyGalleryBlock([])).toBeNull();
    expect(bodyGalleryBlock(Array.from({ length: 21 }, () => first))).toBeNull();
    expect(bodyGalleryBlock([first, { ...first, link: 'javascript:alert(1)' }])).toBeNull();
    expect(bodyGalleryBlock([{ ...first, caption: 'x'.repeat(2001) }])).toBeNull();
    expect(bodyGalleryBlock([{ ...first, align: 'left' }])).toBeNull();
    expect(bodyGalleryBlock([{ ...first, id: 'not-a-media-id' }])).toBeNull();
  });

  it('round-trips existing explicit alt, escaped UUIDs, captions and links without changing other blocks', () => {
    const original = `~~~bx-gallery\n${JSON.stringify(
      {
        items: [
          {
            id: first.id.toUpperCase(),
            alt: 'Library alt',
            caption: 'Caption',
            link: 'https://example.org/',
          },
          { id: first.id, alt: '' },
          { id: first.id },
        ],
      },
      null,
      2,
    )}\n~~~`;
    const source = `Before\n\n${original}\n\nAfter\n\n${original}`;
    const galleries = bodyGalleries(source);
    expect(galleries).toHaveLength(2);
    const gallery = galleries[0];
    if (gallery === undefined) throw new Error('Expected gallery');
    const replacement = bodyGalleryBlock(
      gallery.items.map(item => ({
        ...item,
        libraryAlt: 'Library alt',
        alt: item.keepAlt ? item.alt : 'Library alt',
      })),
    );
    expect(data(replacement)).toEqual({
      items: [
        {
          id: first.id,
          align: 'full',
          alt: 'Library alt',
          caption: 'Caption',
          link: 'https://example.org/',
        },
        { id: first.id, align: 'full', alt: '' },
        { id: first.id, align: 'full' },
      ],
    });
    // Hydration fills inherited alt from the library before saving; explicit empty overrides stay distinct.
    expect(gallery.items.map(item => item.keepAlt)).toEqual([true, true, false]);
    const result = replaceBodyGallery(source, gallery, 'REPLACEMENT');
    expect(result.source).toBe(`Before\n\nREPLACEMENT\n\nAfter\n\n${original}`);
    expect(result.caret).toBe(19);
  });

  it('ignores nested examples, indented and malformed blocks, unsafe links and extra members', () => {
    const block = bodyGalleryBlock([first]);
    expect(bodyGalleries(`\`\`\`\`markdown\n${block}\n\`\`\`\`\n\n${block}`)).toHaveLength(1);
    expect(bodyGalleries(`    ${block?.replaceAll('\n', '\n    ')}`)).toEqual([]);
    expect(bodyGalleries(`- List item\n  ${block?.replaceAll('\n', '\n  ')}`)).toEqual([]);
    for (const value of [
      { items: [] },
      { items: [{ id: first.id, extra: true }] },
      { items: [{ id: first.id, link: 'javascript:alert(1)' }] },
      { items: [{ id: first.id, align: 'left' }] },
    ]) {
      expect(bodyGalleries(`\`\`\`bx-gallery\n${JSON.stringify(value)}\n\`\`\``)).toEqual([]);
    }
    expect(bodyGalleries('```bx-gallery\n{broken}\n```')).toEqual([]);
  });
});
