// Schema check of the design sources (plan/90-reference/93-design-system.md R-93-01, R-93-02, R-93-08; issue #74):
// validates design/tokens.json and design/contrast-pairs.json against design/tokens.schema.json (the pairs against its
// $defs/contrastPairs entry) and cross-checks the pairs against the role names of both schemes.
// Usage: node tools/tokens/check.mjs [--tokens <file>] [--pairs <file>] [--schema <file>]; exit 0 valid, 1 invalid.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import Ajv2020 from 'ajv/dist/2020.js';

import { withAdminDefaults, withAdminPairs } from '../../libs/core/basics/admin-defaults.ts';
import { categoricalColors } from '../../libs/core/basics/categorical.ts';
import { projectColorRoles } from '../../libs/core/basics/project-colors.ts';

const designDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'design');
const schemes = ['light', 'dark'];
const BAND_ROLE = /^(on-)?band-(muted|dark)(-variant|-link|-end)?$/;

// One readable line per ajv error: "<path>: <problem>"
function describe(error) {
  const path =
    error.instancePath === '' ? '(root)' : error.instancePath.slice(1).replaceAll('/', '.');
  const { params } = error;

  if (error.keyword === 'required') {
    return `${path}: missing property "${params.missingProperty}"`;
  }

  if (error.keyword === 'additionalProperties') {
    return `${path}: unknown property "${params.additionalProperty}" (typo?)`;
  }

  if (error.keyword === 'pattern') {
    return `${path}: value does not match ${params.pattern}`;
  }

  if (error.keyword === 'enum') {
    return `${path}: must be one of ${params.allowedValues.join(', ')}`;
  }

  return `${path}: ${error.message}`;
}

// Roles the pairing matrix has to cover (R-93-02, R-21-60): every on-X role against X at 4.5:1, outline and focus ring
// against surface and surface-variant at 3:1, primary against surface as large text at 3:1, heading and link against
// the background and the first container at 4.5:1.
function requiredPairs(roles) {
  const required = [];

  for (const name of Object.keys(roles)) {
    const match = /^(inverse-)?on-(.+)$/.exec(name);

    if (match) {
      const background = `${match[1] ?? ''}${match[2]}`;

      if (Object.hasOwn(roles, background)) {
        required.push([name, background, 4.5]);
      }
    }
  }

  for (const foreground of ['outline', 'focus-ring']) {
    for (const background of ['surface', 'surface-variant']) {
      required.push([foreground, background, 3]);
    }
  }

  required.push(['primary', 'surface', 3]);

  for (const foreground of ['heading', 'link']) {
    for (const background of ['background', 'surface-container-low']) {
      required.push([foreground, background, 4.5]);
    }
  }

  return required;
}

// Pure validation. Returns a list of messages, empty when valid.
export function validate(tokens, pairs, schema) {
  const ajv = new Ajv2020({ allErrors: true });

  ajv.addSchema(schema);

  const checkTokens = ajv.getSchema(schema.$id);
  const checkPairs = ajv.getSchema(`${schema.$id}#/$defs/contrastPairs`);
  const errors = [];

  if (!checkTokens(tokens)) {
    errors.push(...checkTokens.errors.map(e => `tokens.json ${describe(e)}`));
  }

  if (!checkPairs(pairs)) {
    errors.push(...checkPairs.errors.map(e => `contrast-pairs.json ${describe(e)}`));
  }

  // The section and footer paddings and the sticky gap are multiples of space.unit and must be steps of space.scale.
  if (errors.length === 0) {
    for (const name of [
      'sectionGap',
      'sectionGapMobile',
      'sectionGapMd',
      'statementGap',
      'footerGap',
      'footerGapMobile',
      'stickyGap',
    ]) {
      if (tokens.layout[name] !== undefined && !tokens.space.scale.includes(tokens.layout[name])) {
        errors.push(
          `tokens.json layout.${name}: must be a step of space.scale (${tokens.space.scale.join(', ')})`,
        );
      }
    }

    if (
      tokens.layout.headerHeightPhoneCompact !== undefined &&
      tokens.layout.logoHeight >= tokens.layout.headerHeightPhoneCompact
    ) {
      errors.push('tokens.json layout.logoHeight: must be below layout.headerHeightPhoneCompact');
    }

    // the logo sits inside the header bar: a taller logo would make the header grow (issue 425)
    if (tokens.layout.logoHeight >= tokens.layout.headerHeight) {
      errors.push('tokens.json layout.logoHeight: must be below layout.headerHeight');
    }
  }

  if (errors.length > 0 || !Array.isArray(pairs)) {
    return errors;
  }

  // Not checked any more: seed.primary/secondary equal color.brand. The rule only held for the basic brand
  // (it is pinned on tokens.default.json in check.test.mjs); a build-out whose primary is dark (navy) needs
  // logo colours that differ from its seeds, because the logo pairs of contrast-pairs.json (3:1 on both
  // schemes) judge color.brand.
  const { seed } = tokens.color;

  const categoryNames = new Set();
  const categoryRoles = new Set();

  for (const [index, { name }] of categoricalColors(tokens.categorical).entries()) {
    if (categoryNames.has(name)) {
      errors.push(`tokens.json categorical: duplicate name "${name}"`);
    }

    categoryNames.add(name);
    categoryRoles.add(`cat-${index + 1}`);
    categoryRoles.add(`on-cat-${index + 1}`);
  }

  // roles the file leaves out of the admin layer count with the starter's values, as the build resolves them
  const resolved = withAdminDefaults(tokens).roles;
  const declared = Object.keys(resolved.light);
  const dark = Object.keys(resolved.dark);
  const projectRoles = new Set(Object.keys(projectColorRoles(tokens.project, 'light')));

  for (const name of new Set([...declared, ...dark])) {
    if (!declared.includes(name) || !dark.includes(name)) {
      errors.push(`tokens.json roles: "${name}" must be declared in both schemes`);
    }
  }

  for (const [scheme, roles] of Object.entries(resolved)) {
    for (const [name, def] of Object.entries(roles)) {
      if (!('fixed' in def)) continue;
      for (const [id, theme] of Object.entries(tokens.themes)) {
        let value = theme;
        for (const key of def.fixed.split('.')) value = value?.[key];
        if (typeof value !== 'string' && typeof value?.[scheme] !== 'string') {
          errors.push(
            `tokens.json themes.${id}.${def.fixed}: missing ${scheme} value for role "${name}"`,
          );
        }
      }
    }
  }

  const known = name =>
    declared.includes(name) ||
    BAND_ROLE.test(name) ||
    categoryRoles.has(name) ||
    projectRoles.has(name);

  for (const name of [
    ...(tokens.headingAccent?.roles ?? []),
    ...(tokens.headingAccent?.backgrounds ?? []),
  ]) {
    if (!known(name)) errors.push(`tokens.json headingAccent: unknown role "${name}"`);
  }
  if (tokens.headingAccent?.roles.includes('on-band-dark-fill')) {
    errors.push(
      'tokens.json headingAccent: on-band-dark-fill is a translucent surface, not a text colour',
    );
  }

  if (tokens.texture.bandDark !== undefined && !declared.includes('on-band-dark-accent')) {
    errors.push(
      'tokens.json texture.bandDark: on-band-dark-accent must be declared in both schemes',
    );
  }
  if (tokens.glass.bandDark !== undefined) {
    if (!Object.hasOwn(tokens.blur ?? {}, tokens.glass.bandDark.blur)) {
      errors.push('tokens.json glass.bandDark.blur: must name a blur token');
    }
    if (!declared.includes('on-band-dark-line')) {
      errors.push('tokens.json glass.bandDark: on-band-dark-line must be declared in both schemes');
    }
  }

  // The default seeds are the seeds of the default theme (R-21-62, R-93-07); the runtime override path
  // starts from them.
  for (const name of ['primary', 'secondary', 'tertiary', 'neutral']) {
    if (seed[name].toLowerCase() !== tokens.themes.basic.seeds[name].toLowerCase()) {
      errors.push(
        `tokens.json color.seed.${name} must equal themes.basic.seeds.${name} (${tokens.themes.basic.seeds[name]})`,
      );
    }
  }

  // Cross references: every role used in a pair exists in both schemes, no duplicate pairs, the matrix is complete.
  const seen = new Set();

  pairs.forEach((pair, index) => {
    const key = `${pair.foreground}/${pair.background}`;

    if (seen.has(key)) {
      errors.push(`contrast-pairs.json ${index}: pair ${key} is listed twice`);
    }

    seen.add(key);
    if (pair.foreground === 'on-band-dark-fill') {
      errors.push(`contrast-pairs.json ${index}: on-band-dark-fill may only be a background`);
    }

    const nonTextRole =
      pair.foreground.startsWith('cat-') || pair.foreground.startsWith('project-');
    if (nonTextRole && (categoryRoles.has(pair.foreground) || projectRoles.has(pair.foreground))) {
      const textPair = pair.kind === 'text' && pair.minRatio >= 4.5;

      if (!textPair && (pair.kind !== 'non-text' || pair.minRatio < 3)) {
        const kind = categoryRoles.has(pair.foreground) ? 'category' : 'project colour';
        errors.push(
          `contrast-pairs.json ${index}: ${kind} on a surface needs non-text contrast of at least 3:1`,
        );
      }
    }

    // A foreground `brand-<key>` is a colour of color.brand (the logo colours, R-21-54), not a role.
    const brandKey = pair.foreground.startsWith('brand-')
      ? pair.foreground.slice('brand-'.length)
      : undefined;

    if (brandKey !== undefined && !Object.hasOwn(tokens.color.brand ?? {}, brandKey)) {
      errors.push(
        `contrast-pairs.json ${index}: brand colour "${brandKey}" does not exist in tokens.json color.brand`,
      );
    }

    if (pair.exemptIn !== undefined && brandKey === undefined) {
      errors.push(
        `contrast-pairs.json ${index}: exemptIn is only allowed for a brand colour, not for "${pair.foreground}"`,
      );
    }

    for (const scheme of schemes) {
      for (const role of brandKey === undefined
        ? [pair.foreground, pair.background]
        : [pair.background]) {
        // the band roles are filled by the resolver for a token file written before they existed (issue 1163)
        if (!known(role)) {
          errors.push(
            `contrast-pairs.json ${index}: role "${role}" does not exist in tokens.json roles.${scheme}`,
          );
        }
      }
    }
  });

  // the pairs of the roles the file leaves out come with their values, as the build checks them
  const checked = withAdminPairs(tokens, pairs);

  for (const [foreground, background, minRatio] of requiredPairs(resolved.light)) {
    const found = checked.find(p => p.foreground === foreground && p.background === background);

    if (!found) {
      errors.push(
        `contrast-pairs.json: required pair ${foreground} on ${background} (${minRatio}:1) is missing`,
      );
    } else if (found.minRatio < minRatio) {
      errors.push(
        `contrast-pairs.json: pair ${foreground} on ${background} needs at least ${minRatio}:1, has ${found.minRatio}:1`,
      );
    }
  }

  return errors;
}

function main() {
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = args.indexOf(name);

    return index === -1 ? fallback : resolve(args[index + 1] ?? '');
  };
  const read = file => JSON.parse(readFileSync(file, 'utf8'));
  const files = {
    tokens: option('--tokens', join(designDir, 'tokens.json')),
    pairs: option('--pairs', join(designDir, 'contrast-pairs.json')),
    schema: option('--schema', join(designDir, 'tokens.schema.json')),
  };
  let errors;

  try {
    errors = validate(read(files.tokens), read(files.pairs), read(files.schema));
  } catch (error) {
    errors = [`cannot read the design sources: ${error.message}`];
  }

  if (errors.length > 0) {
    process.stderr.write(
      `tokens: schema check failed (${errors.length})\n${errors.map(e => `  ${e}\n`).join('')}`,
    );
    process.exit(1);
  }

  process.stdout.write('tokens: tokens.json and contrast-pairs.json match tokens.schema.json\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
