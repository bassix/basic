// Tonal palettes (R-93-02): HCT palettes 0..100 from each colour seed. `neutral-variant` follows Material 3: hue of the
// neutral seed, chroma 8. Every other palette name is a seed name.
import { argbFromHex, Hct, hexFromArgb, TonalPalette } from '@material/material-color-utilities';

export const TONES = 101;
export const NEUTRAL_VARIANT_CHROMA = 8;

const HEX = /^#[0-9a-f]{6}$/i;

export function normalizeHex(value: string, label: string): string {
  if (typeof value !== 'string' || !HEX.test(value)) {
    throw new Error(
      `${label} must be a 6-digit hex colour (#rrggbb), got ${JSON.stringify(value)}`,
    );
  }

  return value.toLowerCase();
}

function tones(palette: TonalPalette): string[] {
  return Array.from({ length: TONES }, (_, tone) => hexFromArgb(palette.tone(tone)));
}

export function buildPalettes(seeds: Record<string, string>): Record<string, string[]> {
  const palettes: Record<string, string[]> = {};

  for (const [name, value] of Object.entries(seeds).sort(([a], [b]) => a.localeCompare(b))) {
    palettes[name] = tones(TonalPalette.fromInt(argbFromHex(normalizeHex(value, `seed ${name}`))));
  }

  const neutral = seeds['neutral'];

  if (neutral !== undefined) {
    const hue = Hct.fromInt(argbFromHex(normalizeHex(neutral, 'seed neutral'))).hue;

    palettes['neutral-variant'] = tones(TonalPalette.fromHueAndChroma(hue, NEUTRAL_VARIANT_CHROMA));
  }

  return palettes;
}

/** Upper limit of the chroma of the surface palette: a strongly coloured background must not tint every container. */
export const SURFACE_MAX_CHROMA = 24;

/** HCT tone (0..100) of a colour. */
export const toneOf = (hex: string): number => Hct.fromInt(argbFromHex(hex)).tone;

/** Tonal palette with the hue and the (capped) chroma of the theme background. */
export function buildSurfacePalette(background: string): string[] {
  const { hue, chroma } = Hct.fromInt(argbFromHex(normalizeHex(background, 'theme surface')));

  return tones(TonalPalette.fromHueAndChroma(hue, Math.min(chroma, SURFACE_MAX_CHROMA)));
}
