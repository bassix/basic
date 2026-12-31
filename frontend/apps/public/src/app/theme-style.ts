import {
  type ContrastPair,
  type SiteTheme,
  type SiteThemeRules,
  type ThemeId,
  type TokenBase,
  siteOverrides,
  siteThemeRules,
} from '@basic/basics';
import { type ThemeStyle } from '@basic/components';

import pairsJson from '../../../../../design/contrast-pairs.json';
import tokensJson from '../../../../../design/tokens.json';

const source = { base: tokensJson as unknown as TokenBase, pairs: pairsJson as ContrastPair[] };
const rules = new Map<string, SiteThemeRules>();

function rulesOf(theme: ThemeId, site: SiteTheme): SiteThemeRules {
  // keyed by what the contract takes from the stored theme, so malformed values neither collide nor add entries
  const key = `${theme}|${JSON.stringify(siteOverrides(site))}`;
  let found = rules.get(key);

  if (found === undefined) {
    found = siteThemeRules(source, theme, site);
    // the stored theme changes only when an admin saves it: a small cache, emptied before it can grow
    if (rules.size >= 16) rules.clear();
    rules.set(key, found);
  }

  return found;
}

/**
 * CSS of the `<style id="bx-theme">` block that the server writes into the head (R-93-06, R-23-16): `color-scheme` and
 * the `--bx-*` role variables of the active theme, with the same selectors as tokens.css
 * (`html[data-theme="x"][data-scheme="y"]`). With a fixed scheme only that scheme of the theme is written; with the
 * choice "system" (`scheme` null) the server cannot know the system setting, so it writes both schemes of the theme and
 * the init script in index.html picks the scheme attribute. The other themes stay in tokens.css; the rest of tokens.css
 * (palettes, space, type, ...) stays in the critical CSS. The stored site theme (seeds and typeface preset, R-93-07)
 * goes through the shared resolver of `@basic/basics` (`siteThemeRules`). Server only: the browser bundle does not
 * contain the token resolver; the block the server wrote stays in the page.
 */
export const themeStyle: ThemeStyle = (theme, scheme, site = {}) => {
  const found = rulesOf(theme, site);

  return `${scheme === null ? `${found.light}${found.dark}` : found[scheme]}${found.font}`;
};
