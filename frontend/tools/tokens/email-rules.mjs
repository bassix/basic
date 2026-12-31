// The one validation rule of design/tokens.email.json. The mail runtime applies the same rule in
// backend/src/Core/Mail/Infrastructure/Mime/MailMessageBuilder.php (TOKEN_COLOURS, COLOUR_PATTERN,
// FONT_PATTERN, RADIUS_MAX, width 320 to 1000): change both together. email-rules.cases.json is the drift
// guard: build.test.mjs and OperatorMailFooterTemplatesTest run the same cases against both copies. `yarn
// tokens:build` and `make doctor` use this file, so the build refuses what the mail would reject. `$`
// without the m flag matches only at the end of the input in JavaScript, like PHP's `\z`.
export const REQUIRED_COLOURS = [
  'background',
  'surface',
  'surface-container-lowest',
  'on-surface',
  'on-surface-variant',
  'primary',
  'on-primary',
  'outline-variant',
];
export const DARK_COLOURS = [
  'background',
  'surface-container-low',
  'surface-container',
  'on-surface',
  'on-surface-variant',
  'outline-variant',
];
export const COLOUR = /^#[0-9a-f]{6}$/;
export const FONT = /^[A-Za-z0-9 ,'-]{1,200}$/;
export const RADIUS_MAX = 32;
export const WIDTH_RANGE = [320, 1000];

// Returns a message naming the offending token (never its value), or null when the set is valid.
export function emailTokenProblem(data) {
  if (
    data === null ||
    typeof data !== 'object' ||
    data.colors === null ||
    typeof data.colors !== 'object'
  ) {
    return 'no colors object';
  }

  for (const [palette, roles] of [
    ['colors', REQUIRED_COLOURS],
    ['colorsDark', DARK_COLOURS],
  ]) {
    if (data[palette] === null || typeof data[palette] !== 'object') {
      return `no ${palette} object`;
    }

    for (const role of roles) {
      const value = data[palette][role];

      if (value === undefined) {
        return `${palette}.${role} is missing`;
      }

      if (typeof value !== 'string' || !COLOUR.test(value)) {
        return `${palette}.${role} is not a #rrggbb colour`;
      }
    }
  }

  if (data.logoHeight !== 48) {
    return 'logoHeight must be 48';
  }

  const bounded = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

  // `type` and `space` reach the e-mail style block as numbers only: strict integers in a range, nothing else.
  for (const style of ['headline-4', 'headline-6', 'title']) {
    const entry = data.type?.[style];

    if (
      !bounded(entry?.size, 1, 96) ||
      !bounded(entry?.lineHeight, 1, 160) ||
      !bounded(entry?.weight, 100, 900)
    ) {
      return `type.${style} needs integer size 1 to 96, lineHeight 1 to 160 and weight 100 to 900`;
    }
  }

  for (const step of ['1', '2', '3', '4', '6', '8']) {
    if (!bounded(data.space?.[step], 0, 96)) {
      return `space.${step} is not an integer from 0 to 96`;
    }
  }

  if (
    data.logoWidth !== undefined &&
    (!Number.isInteger(data.logoWidth) || data.logoWidth < 1 || data.logoWidth > 576)
  ) {
    return 'logoWidth must be an integer from 1 to 576';
  }

  if (typeof data.fontFamily !== 'string' || !FONT.test(data.fontFamily)) {
    return 'fontFamily is not 1 to 200 characters of letters, digits, space, comma, apostrophe and hyphen';
  }

  if (!Number.isInteger(data.width) || data.width < WIDTH_RANGE[0] || data.width > WIDTH_RANGE[1]) {
    return `width must be an integer from ${WIDTH_RANGE[0]} to ${WIDTH_RANGE[1]}`;
  }

  if (!Number.isInteger(data.radius) || data.radius < 0 || data.radius > RADIUS_MAX) {
    return `radius must be an integer from 0 to ${RADIUS_MAX}`;
  }

  return null;
}

const luminance = hex => {
  const [r, g, b] = [1, 3, 5]
    .map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

// The dark mail pairs are mail-only (kept out of design/contrast-pairs.json so the website themes stay as they are):
// text and secondary text on both dark surfaces need 4.5:1, for the starter and for every build-out (issue 1366).
export function darkMailContrastProblem(data) {
  for (const text of ['on-surface', 'on-surface-variant']) {
    for (const surface of ['surface-container-low', 'surface-container']) {
      const [a, b] = [luminance(data.colorsDark[text]), luminance(data.colorsDark[surface])];

      if ((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 4.5) {
        return `colorsDark.${text} on colorsDark.${surface} is below 4.5:1`;
      }
    }
  }

  return null;
}
