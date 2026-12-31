import { fontStack } from './theme-css';
import type { FontToken } from './types';

describe('font-stack formatting', () => {
  it.each<[FontToken, string]>([
    [{ family: 'Jost', fallbacks: [] }, 'Jost'],
    [
      { family: 'system-ui', fallbacks: ['-apple-system', 'Segoe UI', 'sans-serif'] },
      'system-ui, -apple-system, "Segoe UI", sans-serif',
    ],
    [{ family: 'Noto.Sans', fallbacks: ['Arial', 'sans-serif'] }, '"Noto.Sans", Arial, sans-serif'],
    [{ family: 'Noto_Sans', fallbacks: ['serif'] }, 'Noto_Sans, serif'],
    [
      { family: 'Łódź Sans', fallbacks: ['Écriture', 'sans-serif'] },
      '"Łódź Sans", "Écriture", sans-serif',
    ],
  ])('formats %j as %s', (font, expected) => {
    expect(fontStack(font)).toBe(expected);
  });

  it('preserves fallback order and the caller’s font definition across repeated calls', () => {
    const font: FontToken = {
      family: 'Project Face',
      fallbacks: ['Second Face', 'Arial', 'serif'],
    };

    expect(fontStack(font)).toBe('"Project Face", "Second Face", Arial, serif');
    expect(fontStack(font)).toBe('"Project Face", "Second Face", Arial, serif');
    expect(font).toEqual({
      family: 'Project Face',
      fallbacks: ['Second Face', 'Arial', 'serif'],
    });
  });
});
