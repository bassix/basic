import tokensJson from '../../../../design/tokens.default.json';

import { resolveSiteTheme, siteThemeRules } from './site-theme.ts';
import type { TokenBase } from './types.ts';

const fontsOf = (rule: string): Record<string, string> =>
  Object.fromEntries(
    [...rule.matchAll(/(--bx-font-[a-z]+):([^;}]+)/g)].map(([, name = '', value = '']) => [
      name,
      value,
    ]),
  );

describe('project typography after preset changes', () => {
  it.each([false, true])('restores project fonts with an explicit accent: %s', hasAccent => {
    const fixture = JSON.parse(JSON.stringify(tokensJson)) as unknown as TokenBase;

    fixture.font.heading = { family: 'Project Heading', fallbacks: ['sans-serif'] };
    fixture.font.body = { family: 'Project Body', fallbacks: ['serif'] };
    fixture.font.mono = { family: 'Project Mono', fallbacks: ['monospace'] };

    if (hasAccent) {
      fixture.font.accent = { family: 'Project Accent', fallbacks: ['cursive'] };
    } else {
      delete fixture.font.accent;
    }

    const before = JSON.stringify(fixture);
    const source = { base: fixture, pairs: [] };

    for (const { preset, heading, body, stack } of [
      {
        preset: 'serif',
        heading: { family: 'Georgia', fallbacks: ['Times New Roman', 'serif'] },
        body: { family: 'Georgia', fallbacks: ['Times New Roman', 'serif'] },
        stack: 'Georgia, "Times New Roman", serif',
      },
      {
        preset: 'system',
        heading: {
          family: 'system-ui',
          fallbacks: ['-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        },
        body: {
          family: 'system-ui',
          fallbacks: ['-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        },
        stack: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      },
      {
        preset: null,
        heading: { family: 'Project Heading', fallbacks: ['sans-serif'] },
        body: { family: 'Project Body', fallbacks: ['serif'] },
        stack: '',
      },
    ]) {
      const site = { fontPreset: preset };
      const resolved = resolveSiteTheme(fixture, 'basic', site, source.pairs);

      expect(resolved.font.heading).toEqual(heading);
      expect(resolved.font.body).toEqual(body);
      expect(resolved.font.mono).toEqual({ family: 'Project Mono', fallbacks: ['monospace'] });

      if (hasAccent) {
        expect(resolved.font.accent).toEqual({ family: 'Project Accent', fallbacks: ['cursive'] });
      } else {
        expect(resolved.font.accent).toBeUndefined();
      }

      const rules = siteThemeRules(source, 'basic', site);

      if (preset === null) {
        expect(rules.font).toBe('');
      } else {
        expect(fontsOf(rules.font)).toEqual({
          '--bx-font-heading': stack,
          '--bx-font-body': stack,
          '--bx-font-mono': '"Project Mono", monospace',
          '--bx-font-accent': hasAccent ? '"Project Accent", cursive' : stack,
        });
      }
    }

    expect(JSON.stringify(fixture)).toBe(before);
  });
});
