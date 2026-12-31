import {
  type ApiViolation,
  type BlockFieldSchema,
  type BlockTypeSchema,
  type PageBlock,
} from '@basic/api';

import {
  addBlock,
  addItem,
  type BlockErrors,
  blockErrors,
  blockPayload,
  errorKey,
  errorLocale,
  MAX_BLOCKS,
  moveBlock,
  newBlock,
  readItems,
  readText,
  removeBlock,
  removeItem,
  setOmitted,
  validLink,
  writeItem,
  writeValue,
} from './block-editor-data';

const HERO: BlockTypeSchema = {
  name: 'x-hero',
  version: 1,
  project: true,
  fields: [
    { name: 'heading', kind: 'plain', translated: true, required: true, max: 80 },
    { name: 'href', kind: 'link', translated: false, required: false, max: 2048 },
    {
      name: 'variant',
      kind: 'choice',
      translated: false,
      required: true,
      options: ['light', 'dark'],
    },
    {
      name: 'cards',
      kind: 'items',
      translated: true,
      required: false,
      max: 2,
      items: [{ name: 'title', kind: 'plain', translated: false, required: false, max: 40 }],
    },
  ],
};
const TEXT: BlockTypeSchema = {
  name: 'text',
  version: 1,
  project: false,
  fields: [{ name: 'body', kind: 'markdown', translated: true, required: true, max: 20000 }],
};
const [heading, href, , cards] = HERO.fields;
if (heading === undefined || href === undefined || cards === undefined) throw new Error('schema');

/** One block of a list, or a failure of the test. */
function pick(blocks: readonly PageBlock[], index: number): PageBlock {
  const block = blocks[index];
  if (block === undefined) throw new Error('No block at ' + String(index));
  return block;
}
function two(): readonly PageBlock[] {
  return addBlock(addBlock([], TEXT, 'a'), HERO, 'b');
}

describe('block list', () => {
  it('starts a block with the defaults of its shared fields only', () => {
    expect(newBlock(HERO, 'b')).toEqual({
      id: 'b',
      type: 'x-hero',
      version: 1,
      shared: { href: '', variant: 'light' },
      translations: {},
      omittedIn: [],
    });
  });

  it('adds up to the limit of 60 blocks, then keeps the list', () => {
    const full = Array.from({ length: MAX_BLOCKS }, (_, at) => newBlock(TEXT, String(at)));
    expect(addBlock(full, TEXT, 'x')).toBe(full);
  });

  it('moves one position and ignores the ends, one list for every language', () => {
    expect(moveBlock(two(), 0, 1).map(block => block.id)).toEqual(['b', 'a']);
    expect(moveBlock(two(), 1, -1).map(block => block.id)).toEqual(['b', 'a']);
    const blocks = two();
    expect(moveBlock(blocks, 0, -1)).toBe(blocks);
    expect(moveBlock(blocks, 1, 1)).toBe(blocks);
  });

  it('removes a block but never a stored block this code cannot handle', () => {
    expect(removeBlock(two(), 0).map(block => block.id)).toEqual(['b']);
    const stored: readonly PageBlock[] = [{ ...newBlock(TEXT, 'u'), unavailable: true }];
    expect(removeBlock(stored, 0)).toBe(stored);
  });
});

describe('values across languages', () => {
  it('writes a translated field into the selected language only and a shared one once', () => {
    let blocks = two();
    blocks = writeValue(blocks, 1, heading, 'de', 'Hallo');
    blocks = writeValue(blocks, 1, heading, 'en', 'Hello');
    blocks = writeValue(blocks, 1, href, 'de', '/de/kontakt');
    expect(blocks[1]?.translations).toEqual({ de: { heading: 'Hallo' }, en: { heading: 'Hello' } });
    expect(blocks[1]?.shared['href']).toBe('/de/kontakt');
    expect(readText(pick(blocks, 1), heading, 'fr')).toBe('');
    expect(readText(pick(blocks, 1), href, 'fr')).toBe('/de/kontakt');
  });

  it('keeps the same order and ids when one language is edited after a move', () => {
    const moved = moveBlock(writeValue(two(), 1, heading, 'de', 'Hallo'), 1, -1);
    expect(moved.map(block => block.id)).toEqual(['b', 'a']);
    expect(readText(pick(moved, 0), heading, 'de')).toBe('Hallo');
    expect(readText(pick(moved, 0), heading, 'en')).toBe('');
  });

  it('omits a block in one language and brings it back, in the order of the languages', () => {
    let blocks = setOmitted(two(), 0, 'fr', true);
    blocks = setOmitted(blocks, 0, 'de', true);
    expect(blocks[0]?.omittedIn).toEqual(['de', 'fr']);
    expect(blocks[1]?.omittedIn).toEqual([]);
    expect(setOmitted(blocks, 0, 'fr', false)[0]?.omittedIn).toEqual(['de']);
  });

  it('edits the records of an items field with its limit', () => {
    let blocks = two();
    blocks = addItem(blocks, 1, cards, 'en');
    blocks = addItem(blocks, 1, cards, 'en');
    blocks = addItem(blocks, 1, cards, 'en');
    blocks = writeItem(blocks, 1, cards, 'en', 1, 'title', 'Two');
    expect(readItems(pick(blocks, 1), cards, 'en')).toEqual([{}, { title: 'Two' }]);
    expect(readItems(pick(blocks, 1), cards, 'de')).toEqual([]);
    expect(readItems(pick(removeItem(blocks, 1, cards, 'en', 0), 1), cards, 'en')).toEqual([
      { title: 'Two' },
    ]);
  });
});

describe('request body', () => {
  it('drops the read marker and empty values and keeps structure, ids and omissions', () => {
    const blocks = setOmitted(
      writeValue(
        writeItem(addItem(two(), 1, cards, 'en'), 1, cards, 'en', 0, 'title', ''),
        1,
        heading,
        'en',
        'Hi',
      ),
      1,
      'fr',
      true,
    );
    const payload = blockPayload([
      ...blocks.slice(0, 1),
      { ...pick(blocks, 1), unavailable: true },
    ]);
    expect(payload[0]).toEqual({
      visibleFrom: null,
      visibleUntil: null,
      id: 'a',
      type: 'text',
      version: 1,
      shared: {},
      translations: {},
      omittedIn: [],
    });
    expect(JSON.stringify(blockPayload(blocks))).not.toContain('unavailable');
    expect(blockPayload(blocks)[1]).toEqual({
      visibleFrom: null,
      visibleUntil: null,
      id: 'b',
      type: 'x-hero',
      version: 1,
      shared: { variant: 'light' },
      translations: { en: { heading: 'Hi', cards: [{}] } },
      omittedIn: ['fr'],
    });
  });
});

describe('links', () => {
  it('accepts a document id only in a general link field', () => {
    const target = 'media:0190aaaa-0000-7000-8000-0000000000e1';
    expect(validLink(target)).toBe(true);
    expect(validLink(target, true)).toBe(false);
    expect(validLink(target + '/file')).toBe(false);
    expect(validLink('media:invalid')).toBe(false);
  });
  it.each(['', 'https://example.org/a', 'HTTPS://example.org/a'])('accepts external %s', value => {
    expect(validLink(value, true)).toBe(true);
  });
  it.each(['/path', 'http://example.org', 'javascript:alert(1)', 'https://user@example.org'])(
    'refuses external %s',
    value => expect(validLink(value, true)).toBe(false),
  );
  it.each(['', '/de/contact', '/', 'https://example.org/a?b=1'])('accepts %s', value => {
    expect(validLink(value)).toBe(true);
  });
  it.each([
    'javascript:alert(1)',
    '//evil.example',
    'http://example.org',
    'mailto:a@example.org',
    '/a\\b',
    'https://user@example.org',
    '/a b',
    'data:text/html,x',
  ])('refuses %s', value => {
    expect(validLink(value)).toBe(false);
  });
});

describe('server errors at the field', () => {
  const errors = blockErrors([
    { field: 'blocks.1.translations.de.heading', code: 'too_long' },
    { field: 'blocks.1.shared.href', code: 'invalid_link' },
    { field: 'blocks.1.translations.en.cards.0.title', code: 'required' },
    { field: 'blocks.0.type', code: 'unknown_type' },
    { field: 'title', code: 'required' },
    { field: 'blocks', code: 'required' },
  ]);

  it('maps the path of a violation to the field that shows it', () => {
    expect(errors[errorKey(1, heading, 'de')]).toBe('too_long');
    expect(errors[errorKey(1, href, 'de')]).toBe('invalid_link');
    expect(errors[errorKey(1, cards, 'en', { at: 0, name: 'title' })]).toBe('required');
    expect(errors[errorKey(1, heading, 'en')]).toBeUndefined();
    expect(errors['list']).toBe('required');
    expect(Object.keys(errors)).toHaveLength(5);
  });

  it('names the language of the first refused translation', () => {
    expect(errorLocale(errors)).toBe('de');
    expect(
      errorLocale(blockErrors([{ field: 'blocks.0.shared.href', code: 'invalid_link' }])),
    ).toBeNull();
  });
});

describe('editor errors keep their field and language', () => {
  const SPLIT: BlockFieldSchema = {
    name: 'cards',
    kind: 'items',
    translated: false,
    required: false,
    max: 2,
    items: [
      { name: 'label', kind: 'plain', translated: true, required: false, max: 80 },
      { name: 'href', kind: 'link', translated: false, required: false, max: 2048 },
    ],
  };

  it('keeps the first code of each mapped key', () => {
    const violations: readonly ApiViolation[] = [
      { field: 'blocks.2.shared.href', code: 'required' },
      { field: 'blocks.2.shared.href', code: 'invalid_link' },
      { field: 'blocks', code: 'required' },
      { field: 'blocks', code: 'too_long' },
    ];
    expect(blockErrors(violations)).toEqual({ '2.shared.href': 'required', list: 'required' });
    expect(violations).toEqual([
      { field: 'blocks.2.shared.href', code: 'required' },
      { field: 'blocks.2.shared.href', code: 'invalid_link' },
      { field: 'blocks', code: 'required' },
      { field: 'blocks', code: 'too_long' },
    ]);
  });

  it('ignores violations that do not address a block of this page', () => {
    const ignored: readonly ApiViolation[] = [
      { field: 'title', code: 'required' },
      { field: 'blocks.2', code: 'required' },
      { field: 'blocks.bad.shared.href', code: 'required' },
      { field: 'other.blocks.2.shared.href', code: 'required' },
    ];
    expect(blockErrors(ignored)).toEqual({});
    expect(ignored).toEqual([
      { field: 'title', code: 'required' },
      { field: 'blocks.2', code: 'required' },
      { field: 'blocks.bad.shared.href', code: 'required' },
      { field: 'other.blocks.2.shared.href', code: 'required' },
    ]);
  });

  it('routes a subfield of a split list through its language or the shared list', () => {
    expect(errorKey(2, SPLIT, 'fr', { at: 3, name: 'label' })).toBe(
      '2.translations.fr.cards.3.label',
    );
    expect(errorKey(2, SPLIT, 'fr', { at: 3, name: 'href' })).toBe('2.shared.cards.3.href');
    expect(errorKey(2, SPLIT, 'fr')).toBe('2.shared.cards');
    expect(SPLIT).toEqual({
      name: 'cards',
      kind: 'items',
      translated: false,
      required: false,
      max: 2,
      items: [
        { name: 'label', kind: 'plain', translated: true, required: false, max: 80 },
        { name: 'href', kind: 'link', translated: false, required: false, max: 2048 },
      ],
    });
  });

  it('names the first supported language of the keys in insertion order', () => {
    const refused: BlockErrors = {
      '0.shared.href': 'invalid_link',
      '0.translations.zz.heading': 'required',
      '0.translations.fr.heading': 'too_long',
      '0.translations.de.heading': 'required',
    };
    expect(errorLocale(refused)).toBe('fr');
    expect(refused).toEqual({
      '0.shared.href': 'invalid_link',
      '0.translations.zz.heading': 'required',
      '0.translations.fr.heading': 'too_long',
      '0.translations.de.heading': 'required',
    });
  });

  it('names no language when no key carries a supported one', () => {
    const empty: BlockErrors = {};
    const unsupported: BlockErrors = { '0.translations.zz.heading': 'required' };
    const incomplete: BlockErrors = { '0.translations.fr': 'required' };

    expect(errorLocale(empty)).toBeNull();
    expect(errorLocale(unsupported)).toBeNull();
    expect(errorLocale(incomplete)).toBeNull();
    expect(empty).toEqual({});
    expect(unsupported).toEqual({ '0.translations.zz.heading': 'required' });
    expect(incomplete).toEqual({ '0.translations.fr': 'required' });
  });
});

const item = <T>(list: readonly T[], at: number): T => {
  const found = list[at];
  if (found === undefined) throw new Error(`No item ${String(at)}`);
  return found;
};

describe('a list of shared records with translated texts (a gallery)', () => {
  const GALLERY: BlockTypeSchema = {
    name: 'gallery',
    version: 1,
    project: false,
    fields: [
      {
        name: 'images',
        kind: 'items',
        translated: false,
        required: true,
        max: 24,
        min: 2,
        items: [
          { name: 'media', kind: 'media', translated: false, required: true },
          { name: 'alt', kind: 'plain', translated: true, required: true, max: 300 },
          { name: 'caption', kind: 'plain', translated: true, required: false, max: 300 },
        ],
      },
    ],
  };
  const images = item(GALLERY.fields, 0);
  const empty = (): readonly PageBlock[] => [newBlock(GALLERY, 'g')];

  it('chooses the images once and gives every language the same ones with its own texts', () => {
    let blocks = empty();
    blocks = addItem(blocks, 0, images, 'de');
    blocks = addItem(blocks, 0, images, 'de');
    blocks = writeItem(blocks, 0, images, 'de', 0, 'media', 'm1');
    blocks = writeItem(blocks, 0, images, 'de', 1, 'media', 'm2');
    blocks = writeItem(blocks, 0, images, 'de', 0, 'alt', 'Eins');
    const current = item(blocks, 0);

    expect(current.shared['images']).toEqual([{ media: 'm1' }, { media: 'm2' }]);
    expect(current.translations.de?.['images']).toEqual([{ alt: 'Eins' }]);
    // English sees both images already, with no text of its own yet
    expect(readItems(current, images, 'en')).toEqual([{ media: 'm1' }, { media: 'm2' }]);
    blocks = writeItem(blocks, 0, images, 'en', 1, 'alt', 'Two');

    expect(readItems(item(blocks, 0), images, 'en')).toEqual([
      { media: 'm1' },
      { media: 'm2', alt: 'Two' },
    ]);
    expect(readItems(item(blocks, 0), images, 'de')).toEqual([
      { media: 'm1', alt: 'Eins' },
      { media: 'm2' },
    ]);
    expect(blockPayload(blocks)[0]?.shared['images']).toEqual([{ media: 'm1' }, { media: 'm2' }]);
  });

  it('removes an image in every language, so each text keeps its picture', () => {
    let blocks = empty();
    for (const [at, media] of ['m1', 'm2', 'm3'].entries()) {
      blocks = addItem(blocks, 0, images, 'de');
      blocks = writeItem(blocks, 0, images, 'de', at, 'media', media);
      blocks = writeItem(blocks, 0, images, 'de', at, 'alt', `de ${media}`);
      blocks = writeItem(blocks, 0, images, 'en', at, 'alt', `en ${media}`);
    }
    blocks = removeItem(blocks, 0, images, 'de', 1);

    expect(readItems(item(blocks, 0), images, 'en')).toEqual([
      { media: 'm1', alt: 'en m1' },
      { media: 'm3', alt: 'en m3' },
    ]);
    expect(readItems(item(blocks, 0), images, 'de')).toEqual([
      { media: 'm1', alt: 'de m1' },
      { media: 'm3', alt: 'de m3' },
    ]);
  });

  it('preserves unrelated values and the original draft when removing from sparse translations', () => {
    const french = Object.freeze({ heading: 'Français' });
    const gallery: PageBlock = Object.freeze({
      ...newBlock(GALLERY, 'g'),
      shared: Object.freeze({
        images: Object.freeze(
          [{ media: 'm1' }, { media: 'm2' }, { media: 'm3' }].map(record => Object.freeze(record)),
        ),
        variant: 'wide',
      }),
      translations: Object.freeze({
        de: Object.freeze({
          heading: 'Deutsch',
          images: Object.freeze(
            [{ alt: 'de m1' }, { alt: 'de m2' }, { alt: 'de m3' }].map(record =>
              Object.freeze(record),
            ),
          ),
        }),
        en: Object.freeze({
          heading: 'English',
          images: Object.freeze([Object.freeze({ alt: 'en m1' })]),
        }),
        fr: french,
      }),
      omittedIn: Object.freeze([]),
    });
    const other = newBlock(TEXT, 't');
    Object.freeze(other.shared);
    Object.freeze(other.translations);
    Object.freeze(other.omittedIn);
    Object.freeze(other);
    const blocks = Object.freeze([gallery, other]);

    const result = removeItem(blocks, 0, images, 'de', 0);
    const current = item(result, 0);

    expect(current.shared['images']).toEqual([{ media: 'm2' }, { media: 'm3' }]);
    expect(current.shared['variant']).toBe('wide');
    expect(current.translations.de?.['images']).toEqual([{ alt: 'de m2' }, { alt: 'de m3' }]);
    expect(current.translations.en?.['images']).toEqual([]);
    expect(current.translations.de?.['heading']).toBe('Deutsch');
    expect(current.translations.en?.['heading']).toBe('English');
    expect(current.translations.fr).toBe(french);
    expect(current.translations.fr).not.toHaveProperty('images');
    expect(item(result, 1)).toBe(other);
    expect(gallery.shared).toEqual({
      images: [{ media: 'm1' }, { media: 'm2' }, { media: 'm3' }],
      variant: 'wide',
    });
    expect(gallery.translations).toEqual({
      de: {
        heading: 'Deutsch',
        images: [{ alt: 'de m1' }, { alt: 'de m2' }, { alt: 'de m3' }],
      },
      en: { heading: 'English', images: [{ alt: 'en m1' }] },
      fr: { heading: 'Français' },
    });
  });

  it('returns the original split list at its maximum without changing images or translations', () => {
    const limitedImages = { ...images, max: 2 };
    const gallery: PageBlock = Object.freeze({
      ...newBlock(GALLERY, 'g'),
      shared: Object.freeze({
        images: Object.freeze([Object.freeze({ media: 'm1' }), Object.freeze({ media: 'm2' })]),
      }),
      translations: Object.freeze({
        de: Object.freeze({
          images: Object.freeze([Object.freeze({ alt: 'de m1' }), Object.freeze({ alt: 'de m2' })]),
        }),
      }),
      omittedIn: Object.freeze([]),
    });
    const blocks = Object.freeze([gallery]);

    expect(addItem(blocks, 0, limitedImages, 'de')).toBe(blocks);
    expect(gallery.shared).toEqual({ images: [{ media: 'm1' }, { media: 'm2' }] });
    expect(gallery.translations).toEqual({
      de: { images: [{ alt: 'de m1' }, { alt: 'de m2' }] },
    });
  });

  it('places the errors of the images in the shared list and those of the texts in their language', () => {
    expect(errorKey(0, images, 'en', { at: 1, name: 'media' })).toBe('0.shared.images.1.media');
    expect(errorKey(0, images, 'en', { at: 1, name: 'alt' })).toBe(
      '0.translations.en.images.1.alt',
    );
    expect(errorKey(0, images, 'en')).toBe('0.shared.images');
  });
});

it('keeps both period boundaries through reordering and payload cleanup', () => {
  const blocks = two().map((block, index) =>
    index === 0
      ? {
          ...block,
          visibleFrom: '2031-11-18T09:00:00Z',
          visibleUntil: '2031-11-19T09:00:00Z',
        }
      : block,
  );
  expect(blockPayload(moveBlock(blocks, 0, 1))[1]).toMatchObject({
    visibleFrom: blocks[0]?.visibleFrom,
    visibleUntil: blocks[0]?.visibleUntil,
  });
  expect(blockErrors([{ field: 'blocks.1.visibleUntil', code: 'not_after_from' }])).toEqual({
    '1.visibleUntil': 'not_after_from',
  });
});
