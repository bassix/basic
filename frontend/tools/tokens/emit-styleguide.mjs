// styleguide-data.json (issue #78): the resolved tokens of every theme (the "presets" of the page; the default theme
// first) in the form the style guide route renders, so the browser needs no token resolver. The contrast values are the
// strings of design/tokens.report.md (same formatter); a theme whose pairings cannot reach their ratio fails the build.
import { headLayoutTokens } from './emit-swatches.mjs';
import { typeStyle } from './emit-utilities.mjs';
import { shadow } from './format.mjs';
import { ratio } from './report.mjs';

// Palettes that differ per theme; error, success, warning and info are shared.
const THEMED = ['primary', 'secondary', 'tertiary', 'neutral', 'neutral-variant'];

function presetOf(tokens) {
  const id = tokens.theme;
  const failing = tokens.pairings.filter(p => !p.pass);

  if (failing.length > 0) {
    const names = failing.map(p => `${p.foreground} on ${p.background} (${p.scheme})`).join(', ');

    throw new Error(`theme "${id}" fails AA: ${names}`);
  }

  return {
    id,
    seed: tokens.color.seed,
    schemes: tokens.schemes,
    pairings: tokens.pairings
      .filter(pair => !pair.informational)
      .map(({ scheme, foreground, background, kind, minRatio, ratio: value, exempt }) => ({
        scheme,
        foreground,
        background,
        kind,
        minRatio,
        ratio: ratio(value),
        ...(exempt && { exempt }),
      })),
    palettes: Object.fromEntries(THEMED.map(name => [name, tokens.palettes[name]])),
  };
}

export function emitStyleguideData(themes) {
  const defaults = themes[0];
  const presets = themes.map(presetOf);

  const { display } = defaults.type.scale;

  return `${JSON.stringify({
    brand: defaults.color.brand ?? {},
    ...(defaults.typography?.smoothing === 'antialiased' && {
      typography: { smoothing: 'antialiased' },
    }),
    ...(defaults.categorical?.length && {
      categorical: defaults.categorical.map(({ name }) => name),
    }),
    ...(defaults.color.brandLabels && { brandLabels: defaults.color.brandLabels }),
    presets,
    palettes: Object.fromEntries(
      Object.entries(defaults.palettes).filter(([name]) => !THEMED.includes(name)),
    ),
    space: defaults.space,
    radius: defaults.radius,
    elevation: Object.fromEntries(
      Object.entries(defaults.elevation).map(([name, e]) => [
        name,
        shadow(e, defaults.effects?.coloredShadows),
      ]),
    ),
    ...(defaults.blur && { blur: defaults.blur }),
    ...(defaults.effects && { effects: defaults.effects }),
    ...(defaults.headingAccent && { headingAccent: defaults.headingAccent }),
    duration: defaults.motion.duration,
    texture: defaults.texture,
    glass: defaults.glass,
    breakpoints: defaults.breakpoints,
    layout: { ...defaults.layout, ...headLayoutTokens(defaults) },
    type: Object.keys(display.styles).map(name => {
      const style = typeStyle(defaults, name);
      const mobile = typeStyle(defaults, name, true);

      return { name, ...style, mobileSize: mobile.size };
    }),
  })}\n`;
}
