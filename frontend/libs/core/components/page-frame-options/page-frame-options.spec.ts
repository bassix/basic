import { STARTER_HEAD_SIZES_TOKENS, headPictureSizes as headSizes } from './page-frame-options';

// The clauses above 2560 px are asserted on their own below; the others test the layout rules without them.
const headPictureSizes = (...args: Parameters<typeof headSizes>): string =>
  headSizes(...args)
    .split(', ')
    .filter(term => !/^\(min-width: (2560|3840)px\)/.test(term))
    .join(', ');

describe('headPictureSizes', () => {
  // Behaviour protected (issue 1439): above 2560 px the root font grows to 20 px at 3840 px, but a browser resolves
  // `rem` in `sizes` against 16 px; without these clauses a 1360 px hero at DPR 2 loads a 2560 px variant.
  it('keeps the container width in px where the root font size grows above 2560 px', () => {
    expect(headSizes('below', 6)).toBe(
      '(min-width: 3840px) 1360px, (min-width: 2560px) calc(68 * (16px + (100vw - 2560px) * 0.003125)), (min-width: 68rem) 68rem, 100vw',
    );
    expect(headSizes('beside', 6).split(', ').slice(0, 2)).toEqual([
      '(min-width: 3840px) 660px',
      '(min-width: 2560px) calc(33 * (16px + (100vw - 2560px) * 0.003125))',
    ]);
  });

  it('derives the clauses from the layout.scale of the project, not from the starter values', () => {
    // 150 % at 3000 px: the root font is 24 px there, the slope (24 - 16) / (3000 - 2000) = 0.008 px per px
    const scale = { from: 2000, to: 3000, max: 150 };

    expect(headSizes('below', 6, { ...STARTER_HEAD_SIZES_TOKENS, scale })).toBe(
      '(min-width: 3000px) 1632px, (min-width: 2000px) calc(68 * (16px + (100vw - 2000px) * 0.008)), (min-width: 68rem) 68rem, 100vw',
    );
    expect(
      headSizes('beside', 6, { ...STARTER_HEAD_SIZES_TOKENS, scale })
        .split(', ')
        .slice(0, 2),
    ).toEqual([
      '(min-width: 3000px) 792px',
      '(min-width: 2000px) calc(33 * (16px + (100vw - 2000px) * 0.008))',
    ]);
  });

  it('keeps the wide container for a picture below the text', () => {
    expect(headPictureSizes('below', 6)).toBe('(min-width: 68rem) 68rem, 100vw');
  });

  // 68 rem container, 2 rem gaps of a 12-column grid: span 6 is 33 rem, 4 is 21.33 rem, 5 is 27.17 rem
  it.each([
    [6, '(min-width: 73.91rem) 33rem, (min-width: 48rem) calc(46vw - 1rem), 100vw'],
    [5, '(min-width: 73.91rem) 27.17rem, (min-width: 48rem) calc(38.33vw - 1.17rem), 100vw'],
    [4, '(min-width: 73.91rem) 21.33rem, (min-width: 48rem) calc(30.67vw - 1.33rem), 100vw'],
  ] as const)(
    'sizes a picture beside the text over %i columns at the container cap',
    (span, sizes) => {
      expect(headPictureSizes('beside', span)).toBe(sizes);
    },
  );

  it('follows the layout tokens of the project', () => {
    // 1280 px container, gutter 3 vw capped at 40 px: the cap is reached at 1280 + 80 = 1360 px (85 rem), span 6 is 39 rem
    expect(
      headPictureSizes('beside', 6, {
        ...STARTER_HEAD_SIZES_TOKENS,
        pageWideWidth: 1280,
        gutter: { min: 16, fluid: 3, max: 40 },
      }),
    ).toBe(
      '(min-width: 85rem) 39rem, (min-width: 83.33rem) calc(50vw - 3.5rem), (min-width: 48rem) calc(47vw - 1rem), 100vw',
    );
    expect(
      headPictureSizes('below', 6, {
        ...STARTER_HEAD_SIZES_TOKENS,
        pageWideWidth: 1280,
        gutter: { min: 16, fluid: 3, max: 40 },
      }),
    ).toBe('(min-width: 80rem) 80rem, 100vw');
  });
  it('keeps the picture full width until lg when requested', () => {
    expect(headPictureSizes('beside', 6, undefined, 'lg')).toBe(
      '(min-width: 73.91rem) 33rem, (min-width: 64rem) calc(46vw - 1rem), 100vw',
    );
  });

  it('keeps an 800 px viewport stacked when the project md is 1024 px', () => {
    const sizes = headPictureSizes('beside', 6, {
      ...STARTER_HEAD_SIZES_TOKENS,
      breakpoints: { md: 1024, lg: 1440 },
    });

    expect(sizes).toBe('(min-width: 73.91rem) 33rem, (min-width: 64rem) calc(46vw - 1rem), 100vw');
    const slotAt800 = sizes.split(', ').find(term => {
      const fromRem = /min-width: ([\d.]+)rem/.exec(term)?.[1];

      return fromRem === undefined || Number(fromRem) * 16 <= 800;
    });

    expect(slotAt800).toBe('100vw');
  });

  it('waits for a custom lg even when the container reaches its cap earlier', () => {
    expect(
      headPictureSizes(
        'beside',
        6,
        {
          ...STARTER_HEAD_SIZES_TOKENS,
          breakpoints: { md: 1024, lg: 1440 },
        },
        'lg',
      ),
    ).toBe('(min-width: 90rem) 33rem, 100vw');
  });

  it.each([0, 4])('uses a fixed 64 px gutter with fluid %i and a 1088 px container', fluid => {
    expect(
      headPictureSizes('beside', 6, {
        ...STARTER_HEAD_SIZES_TOKENS,
        gutter: { min: 64, fluid, max: 64 },
      }),
    ).toBe('(min-width: 76rem) 33rem, (min-width: 48rem) calc(50vw - 5rem), 100vw');
  });

  it('uses the minimum gutter until the fluid gutter exceeds it', () => {
    expect(
      headPictureSizes('beside', 6, {
        ...STARTER_HEAD_SIZES_TOKENS,
        pageWideWidth: 1600,
        gutter: { min: 48, fluid: 4, max: 80 },
      }),
    ).toBe(
      '(min-width: 108.7rem) 49rem, (min-width: 75rem) calc(46vw - 1rem), (min-width: 48rem) calc(50vw - 4rem), 100vw',
    );
  });

  it('uses the project grid gap for both capped and fluid slots', () => {
    expect(headPictureSizes('beside', 6, { ...STARTER_HEAD_SIZES_TOKENS, gap: 48 })).toBe(
      '(min-width: 73.91rem) 32.5rem, (min-width: 48rem) calc(46vw - 1.5rem), 100vw',
    );
  });
});
