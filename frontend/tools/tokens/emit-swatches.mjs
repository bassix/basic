// theme-swatches.json (issue 167): the primary and the secondary seed of every theme, in the order of the themes. The
// theme switcher paints its swatch pairs from it, so the swatches are the colours of the generated themes and the page
// shell does not ship the much larger styleguide-data.json.
export function emitThemeSwatches(themes) {
  const swatches = themes.map(tokens => ({
    id: tokens.theme,
    primary: tokens.color.seed.primary,
    secondary: tokens.color.seed.secondary,
  }));

  return `${JSON.stringify(swatches, null, 2)}\n`;
}

// layout-tokens.json (issue 1373): the measures the head picture `sizes` of a managed Page derive from, so the page
// does not ship styleguide-data.json for its frame measures. Values match the generated CSS and head grid.
export function headLayoutTokens(tokens) {
  const { pageWideWidth, gutter, scale } = tokens.layout;
  const { md, lg } = tokens.breakpoints;

  return { pageWideWidth, gutter, breakpoints: { md, lg }, gap: tokens.space.unit * 8, scale };
}

export function emitLayoutTokens(tokens) {
  return `${JSON.stringify(headLayoutTokens(tokens), null, 2)}\n`;
}
