import { ApiError, type MediaAsset } from '@basic/api';
import { FAKE_MEDIA } from '@basic/api/fake';
import { defer, firstValueFrom, of, throwError } from 'rxjs';

import core from '../../../../i18n/en/core.json';
import linkTitles from '../../../../testing/document-link-titles.json';

import {
  MEDIA_FOLDER_ACTIONS,
  MEDIA_KIND_TEXTS,
  MEDIA_STATE_TONES,
  mediaAddressWithName,
  mediaAltIsFileName,
  mediaAltSuggestion,
  mediaDefaultTitle,
  mediaDocumentLink,
  mediaError,
  mediaKindText,
  mediaLabel,
  mediaPublicTitle,
  mediaSelectionText,
  mediaSourceSet,
  mediaThumbnail,
  mediaTypeLabel,
  retryOnceAfterUnavailable,
} from './media-data';

describe('media presentation', () => {
  it('exchanges only the name in a public address and leaves any other address alone', () => {
    const base = `/media/00000000-0000-4000-8000-000000000101/v1-${'a'.repeat(64)}`;
    expect(mediaAddressWithName(`${base}/summer-fete-1600.webp`, 'party')).toBe(
      `${base}/party-1600.webp`,
    );
    // A name may end in digits: only the last number before the extension is the width.
    expect(mediaAddressWithName(`${base}/fete-2026-1600.webp`, 'fete-2027')).toBe(
      `${base}/fete-2027-1600.webp`,
    );
    const document = '/media/00000000-0000-4000-8000-000000000102/d1';
    expect(mediaAddressWithName(`${document}/catalogue-2026.pdf`, 'prices')).toBe(
      `${document}/prices.pdf`,
    );
    expect(mediaAddressWithName(`${document}/module.tar.gz`, 'example')).toBe(
      `${document}/example.tar.gz`,
    );
    expect(mediaAddressWithName('/api/admin/media/x/original', 'party')).toBe(
      '/api/admin/media/x/original',
    );
  });
  it('names a plain address and takes a name away again', () => {
    const base = `/media/00000000-0000-4000-8000-000000000101/v1-${'a'.repeat(64)}`;
    // A file from before the upgrade has no name: its address is the width alone.
    expect(mediaAddressWithName(`${base}/1600.webp`, 'party')).toBe(`${base}/party-1600.webp`);
    expect(mediaAddressWithName(`${base}/1600.webp`, '')).toBe(`${base}/1600.webp`);
    expect(mediaAddressWithName(`${base}/party-1600.webp`, '')).toBe(`${base}/1600.webp`);
    expect(mediaAddressWithName(`${base}/2024-1600.webp`, 'team-2024')).toBe(
      `${base}/team-2024-1600.webp`,
    );
    const document = '/media/00000000-0000-4000-8000-000000000102/d1';
    expect(mediaAddressWithName(`${document}/document.pdf`, 'prices')).toBe(
      `${document}/prices.pdf`,
    );
    expect(mediaAddressWithName(`${document}/prices.pdf`, '')).toBe(`${document}/document.pdf`);
    expect(mediaAddressWithName(`${document}/prices.tar.gz`, '')).toBe(
      `${document}/document.tar.gz`,
    );
  });
  it('shares ordered folder actions with independent deletion permission', () => {
    expect(MEDIA_FOLDER_ACTIONS).toEqual([
      { action: 'move', key: 'media.folderMove.action', permission: 'media.update' },
      { action: 'rename', key: 'media.renameFolder', permission: 'media.update' },
      { action: 'delete', key: 'media.deleteFolder', permission: 'media.delete' },
    ]);
  });
  const item = FAKE_MEDIA[0];
  if (item === undefined) throw new Error('Missing fixture');
  it('derives a bounded title from the filename without its last extension', () => {
    expect(mediaDefaultTitle('  summer_trip-final.photo.png')).toBe('summer trip final photo');
    expect(mediaDefaultTitle('  no-extension  ')).toBe('no extension');
    expect(mediaDefaultTitle(null)).toBe('');
    expect(mediaDefaultTitle('😀'.repeat(501) + '.png')).toBe('😀'.repeat(500));
    expect(MEDIA_STATE_TONES).toMatchObject({
      processing: 'info',
      failed: 'error',
      interrupted: 'warning',
    });
  });
  it('suggests the localized title, then the words of the file name, and never an alt text', () => {
    const asset = {
      ...item,
      title: { de: ' Sommerreise ' },
      alt: { en: 'Written alt', de: '  ' },
      filename: 'summer_trip.final-photo.png',
    };
    expect(mediaAltSuggestion(asset, 'en')).toBe('summer trip final photo');
    expect(mediaAltSuggestion(asset, 'de')).toBe('Sommerreise');
    expect(mediaAltSuggestion({ ...asset, filename: undefined }, 'pl')).toBe('');
    expect(asset.alt.de).toBe('  ');
  });
  it.each<readonly [string, string | null | undefined, boolean]>([
    ['summer trip final photo', 'summer_trip.final-photo.png', true],
    ['  Summer_Trip  final.PHOTO ', 'summer_trip.final-photo.png', true],
    ['Our summer trip', 'summer_trip.final-photo.png', false],
    ['', 'summer_trip.png', false],
    ['anything', null, false],
    ['', '.png', false],
  ])('tells whether the alt text %j repeats the file name %s: %s', (alt, filename, expected) => {
    expect(mediaAltIsFileName(alt, filename)).toBe(expected);
  });
  // The backend renders the same file and shows that each label reads as its title (issue 2598).
  it('writes every ASCII punctuation mark of a title so that it is shown as written', () => {
    const marks = Array.from({ length: 94 }, (_, at) => String.fromCharCode(33 + at)).filter(
      mark => !/[0-9a-z]/i.test(mark),
    );
    const titles = marks.flatMap(mark => [mark, mark + mark, `${mark}word${mark}`]);
    expect(linkTitles.map(row => row.title).slice(0, titles.length)).toEqual(titles);
    const id = '019a0000-0000-7000-8000-00000000abcd';
    for (const { title, label } of linkTitles) {
      expect(mediaDocumentLink(id, title)).toBe(`[${label}](media:${id})`);
    }
  });
  it('builds the link by id of a document with a plain label, and none for another id or an empty label', () => {
    const id = '019A0000-0000-7000-8000-00000000ABCD';
    expect(mediaDocumentLink(id, '  Price   list\n2026 ')).toBe(
      '[Price list 2026](media:019a0000-0000-7000-8000-00000000abcd)',
    );
    expect(mediaDocumentLink(id, 'a [b] *c* _d_ `e` <f> \\')).toBe(
      '[a \\[b\\] \\*c\\* \\_d\\_ \\`e\\` \\<f\\> \\\\](media:019a0000-0000-7000-8000-00000000abcd)',
    );
    // A pipe would end the cell of a table.
    expect(mediaDocumentLink(id, 'Price | List')).toBe(
      '[Price \\| List](media:019a0000-0000-7000-8000-00000000abcd)',
    );
    expect(mediaDocumentLink(id, '   ')).toBeNull();
    expect(mediaDocumentLink('not-an-id', 'Price list')).toBeNull();
    expect(mediaDocumentLink(`${id})[x](https://example.invalid`, 'Price list')).toBeNull();
  });
  it('takes the label of a selection that is one link, and any other selection as it is', () => {
    expect(mediaSelectionText('[List](https://example.com/list_(2).pdf)')).toBe('List');
    expect(mediaSelectionText(' [a \\[b\\]](/list.pdf "The list") ')).toBe('a [b]');
    for (const words of ['the list', '[a](x) and [b](y)', '![a](x)', 'see [a](x)', '[a]']) {
      expect(mediaSelectionText(words)).toBe(words);
    }
  });
  it('names the titles a release of a document makes public, and none for anything else', () => {
    const document = { kind: 'document', title: { en: 'List', de: 'Liste', fr: 'List', it: ' ' } };
    expect(mediaPublicTitle(document)).toBe('List · Liste');
    expect(mediaPublicTitle({ ...document, releaseState: 'public' })).toBe('');
    expect(mediaPublicTitle({ ...document, kind: 'image' })).toBe('');
  });
  it('prefers the requested language and only renders published image variants', () => {
    expect(mediaLabel(item, 'de')).toBe('Brand banner');
    expect(mediaLabel({ ...item, title: { de: 'Titel' } }, 'de')).toBe('Titel');
    expect(
      mediaLabel({ ...item, title: { en: 'English', de: 'Seitentitel', pl: '  ' } }, 'pl', 'de'),
    ).toBe('Seitentitel');
    expect(mediaLabel({ ...item, title: {}, alt: { en: 'not a title' } }, 'en')).toBe(
      'brand banner',
    );
    expect(mediaThumbnail({ ...item, status: 'processing' })).toBeNull();
    expect(
      mediaThumbnail({
        ...item,
        variants: [{ ...item.variants[0], mime: 'image/svg+xml' }],
      } as MediaAsset),
    ).toBeNull();
    expect(mediaThumbnail(item)).toBe('/assets/brand/banner/basic-banner-light-mode.webp');
  });
  it('offers actual generated width candidates without original or unsupported formats', () => {
    const variant = item.variants[0];
    if (!variant) throw new Error('Missing variant');
    const asset = {
      ...item,
      variants: [
        { ...variant, width: 3840, url: '/large.webp' },
        { ...variant, width: 160, url: '/small.webp' },
        { ...variant, width: 960, url: '/medium.webp' },
        { ...variant, width: 8192, url: '/original', mime: 'image/svg+xml' },
      ],
    };
    expect(mediaSourceSet(asset)).toBe('/small.webp 160w, /medium.webp 960w, /large.webp 3840w');
    expect(mediaSourceSet({ ...asset, status: 'processing' })).toBeNull();
  });
  it('selects an adequate generated raster variant independent of response order', () => {
    const variant = item.variants[0];
    if (!variant) throw new Error('Missing variant');
    const asset = {
      ...item,
      variants: [
        { ...variant, width: 160, url: '/small.webp' },
        { ...variant, width: 1280, url: '/large.webp' },
        { ...variant, width: 640, url: '/medium.webp' },
      ],
    };
    expect(mediaThumbnail(asset)).toBe('/medium.webp');
    expect(mediaThumbnail(asset, 1000)).toBe('/large.webp');
    expect(mediaThumbnail(asset, 2000)).toBe('/large.webp');
    expect(asset.variants[0]?.url).toBe('/small.webp');
  });
  it.each([
    [403, 'forbidden'],
    [413, 'tooLarge'],
    [415, 'type'],
    [422, 'invalid'],
    [429, 'limited'],
    [507, 'capacity'],
  ])('maps %s without displaying server text', (status, key) => {
    expect(mediaError(new ApiError(status), 'upload')).toBe(`media.error.${key}`);
  });
  it('names a running backup instead of a busy service', () => {
    const busy = new ApiError(503, { code: 'storage_busy', retryAfter: 60 });
    expect(mediaError(busy, 'upload')).toBe('media.error.storageBusy');
    expect(mediaError(new ApiError(503), 'upload')).toBe('media.error.retry');
  });
  it('distinguishes in-use deletion from optimistic edit conflicts', () => {
    expect(mediaError(new ApiError(409), 'delete')).toBe('media.error.inUse');
    expect(mediaError(new ApiError(409), 'save')).toBe('media.error.conflict');
  });
  it('retries a retryable 503 once, never a second 503 or another failure', async () => {
    const calls = { n: 0 };
    const failing = (status: number) =>
      defer(() => {
        calls.n += 1;
        return calls.n === 1 || status === 503
          ? throwError(() => new ApiError(status, { retryAfter: 0 }))
          : of('ok');
      }).pipe(retryOnceAfterUnavailable());
    await expect(firstValueFrom(failing(500))).rejects.toMatchObject({ status: 500 });
    expect(calls.n).toBe(1);
    calls.n = 0;
    await expect(firstValueFrom(failing(503).pipe())).rejects.toMatchObject({ status: 503 });
    expect(calls.n).toBe(2);
    calls.n = 0;
    const once = defer(() => {
      calls.n += 1;
      return calls.n === 1 ? throwError(() => new ApiError(503, { retryAfter: 0 })) : of('ok');
    }).pipe(retryOnceAfterUnavailable());
    await expect(firstValueFrom(once)).resolves.toBe('ok');
  });
  it.each<readonly [MediaAsset['title'], string | null, string]>([
    [{ fr: '  Atelier  ', de: 'Standard' }, 'fallback.png', '  Atelier  '],
    [{ fr: ' \t ', de: ' Standard ' }, 'fallback.png', ' Standard '],
    [{ fr: ' ', de: '' }, 'travel_photo-final.PNG', 'travel photo final'],
    [{}, null, ''],
  ])(
    'labels titles %j with filename %s as %s without changing metadata',
    (title, filename, expected) => {
      const asset: MediaAsset = { ...item, title, filename };
      const before = JSON.stringify(asset);
      expect(mediaLabel(asset, 'fr', 'de')).toBe(expected);
      expect(JSON.stringify(asset)).toBe(before);
    },
  );
  it.each<readonly [string | null | undefined, string]>([
    ['application/pdf', 'PDF'],
    ['image/webp', 'WEBP'],
    ['image/svg+xml', 'SVG+XML'],
    [null, ''],
    [undefined, ''],
  ])('uppercases the MIME subtype %s', (mime, expected) => {
    expect(mediaTypeLabel({ ...item, mime })).toBe(expected);
  });
});

it('has a text for each kind behind every listed key, and lists every such text', () => {
  const keys = (value: object, prefix = ''): string[] =>
    Object.entries(value).flatMap(([key, text]) =>
      typeof text === 'object' ? keys(text as object, `${prefix}${key}.`) : [prefix + key],
    );
  const shared = new Set(keys(core.media));
  for (const kind of ['document', 'image'] as const) {
    expect(keys(core.media[kind]).sort()).toEqual([...MEDIA_KIND_TEXTS[kind]].sort());
    for (const key of MEDIA_KIND_TEXTS[kind]) expect(shared).toContain(key);
  }
  expect(mediaKindText('media.search', 'document')).toBe('media.document.search');
  expect(mediaKindText('media.search', 'image')).toBe('media.search');
  expect(mediaKindText('media.drop', undefined)).toBe('media.drop');
  expect(mediaKindText('media.conflict', 'document')).toBe('media.conflict');
});
