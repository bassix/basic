import { type PublicMeasure, legalFrameFailures, publicFrameFailures } from './layout-measure';

const edge = { left: 120, right: 1320 };
const expected = { content: 1200, minGutter: 16 };
const valid = (): PublicMeasure => ({
  width: 1440,
  scrollWidth: 1440,
  header: edge,
  main: edge,
  footer: edge,
  placed: [{ ...edge, where: 'greeting', kind: 'content' }],
  insets: [
    { ...edge, where: 'header bar', padding: 0 },
    { ...edge, where: 'footer', padding: 0 },
  ],
});

describe('public layout measurements', () => {
  it('accepts aligned frames and sections', () => {
    expect(publicFrameFailures(valid(), expected, 1440)).toEqual([]);
  });

  it.each([
    ['both margins', { left: 144, right: 1296 }],
    ['end margin', { left: 120, right: 1296 }],
  ] as const)('catches a section with %s', (_name, placed) => {
    const measure = {
      ...valid(),
      placed: [{ ...placed, where: 'greeting', kind: 'content' as const }],
    };
    expect(publicFrameFailures(measure, expected, 1440)).toContain('greeting: right edge');
  });

  it.each(['header', 'footer'] as const)('catches a margin on the %s contents', part => {
    const measure = {
      ...valid(),
      insets: [{ left: 144, right: 1296, where: part, padding: 0 }],
    };
    expect(publicFrameFailures(measure, expected, 1440)).toEqual([
      `${part}: left edge`,
      `${part}: right edge`,
    ]);
  });

  it('catches a narrow legal main column', () => {
    expect(
      legalFrameFailures({ left: 440, right: 1000 }, [], { left: 440, right: 1320 }),
    ).toContain('legal 0: right edge');
  });

  it('catches capped legal prose inside a full main column', () => {
    expect(legalFrameFailures(edge, [{ left: 120, right: 800 }], edge)).toEqual([
      'legal 1: right edge',
    ]);
  });

  it('rejects missing frames, extra padding, overflow and over-wide content', () => {
    expect(
      publicFrameFailures(
        {
          ...valid(),
          header: null,
          footer: { left: 0, right: 1440 },
          insets: [{ ...edge, where: 'footer', padding: 24 }],
          placed: [{ left: -8, right: 1450, where: 'hero', kind: 'full' }],
        },
        expected,
        1440,
      ),
    ).toEqual(
      expect.arrayContaining([
        'header: missing frame',
        'footer: minimum gutter',
        'footer: content too wide',
        'footer: own gutter',
        'hero: outside viewport left',
        'hero: outside viewport right',
      ]),
    );
  });

  it('permits narrower reading columns and one pixel of edge rounding', () => {
    expect(
      publicFrameFailures(
        {
          ...valid(),
          placed: [{ left: 121, right: 800, where: 'prose', kind: 'reading' }],
        },
        expected,
        1440,
      ),
    ).toEqual([]);
  });
});
