import { type ContrastPair, siteThemeRules, type ThemeSource, type TokenBase } from '@basic/basics';
import { type SiteThemeCss } from '@basic/contexts/website/admin/site';

import pairsJson from '../../../../../design/contrast-pairs.json';
import tokensJson from '../../../../../design/tokens.json';

/** The token file and contrast pairs of the build: the runtime theme and the live preview of the settings (R-32-22). */
export const themeSource: ThemeSource = {
  base: tokensJson as unknown as TokenBase,
  pairs: pairsJson as ContrastPair[],
};

/**
 * The runtime theme of the site settings (R-93-07): the shared resolver turns the active theme with the stored site
 * theme (seeds and typeface preset) into the rules of tokens.css for both schemes and the fonts.
 */
export const siteThemeCss: SiteThemeCss = (theme, site) => {
  const { light, dark, font } = siteThemeRules(themeSource, theme, site);

  return `${light}${dark}${font}`;
};
