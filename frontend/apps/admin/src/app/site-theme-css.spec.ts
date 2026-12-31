import { siteThemeRules } from '@basic/basics';

import { itStarter } from '../../../../libs/core/testing/starter-themes';

import { siteThemeCss, themeSource } from './site-theme-css';

describe('siteThemeCss', () => {
  itStarter('writes both schemes of the active theme with the selectors of tokens.css', () => {
    const css = siteThemeCss('indigo', { seeds: { primary: '#c2185b' } });

    expect(css).toContain('html[data-theme="indigo"][data-scheme="light"]{color-scheme:light;');
    expect(css).toContain('html[data-theme="indigo"][data-scheme="dark"]{color-scheme:dark;');
  });

  it('is the shared resolver for the build tokens: colours of both schemes and the fonts of the preset', () => {
    const site = { seeds: { primary: '#1565c0' }, fontPreset: 'serif' };
    const { light, dark, font } = siteThemeRules(themeSource, 'basic', site);

    expect(siteThemeCss('basic', site)).toBe(`${light}${dark}${font}`);
    expect(font).toContain('--bx-font-heading:Georgia');
  });
});
