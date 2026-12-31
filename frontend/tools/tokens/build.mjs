// Token pipeline (plan/90-reference/93-design-system.md R-93-02 to R-93-04, R-93-07; issue #75): reads
// design/tokens.json and design/contrast-pairs.json, resolves every theme with resolveThemes (libs/core/basics, no
// override; the default theme first) and writes tokens.css, utilities.css, base.css and material-theme.scss to
// libs/project/basics-generated/ (gitignored)
// plus the committed report design/tokens.report.md and the e-mail set design/tokens.email.json. Same input gives
// byte-identical files; a pairing that cannot be corrected aborts.
// The sources are validated with check.mjs (schema, cross references, required pairs) before anything is generated.
// Usage: node tools/tokens/build.mjs [--check] [--design <dir>] [--out <dir>]
//   --check writes nothing and fails when a file is stale; --design and --out redirect the inputs (tokens.json,
//   contrast-pairs.json, tokens.schema.json; the report is written there) and the generated CSS (tests).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { defaultedRoles } from '../../libs/core/basics/admin-defaults.ts';
import { resolveThemes } from '../../libs/core/basics/resolve.ts';

import { validate } from './check.mjs';
import { emitBaseCss, emitTokensCss } from './emit-css.mjs';
import { emitEmail, pngSize } from './emit-email.mjs';
import { emitMaterialScss } from './emit-material.mjs';
import { emitStyleguideData } from './emit-styleguide.mjs';
import { emitLayoutTokens, emitThemeSwatches } from './emit-swatches.mjs';
import { emitUtilitiesCss } from './emit-utilities.mjs';
import { emitReport } from './report.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const option = (name, fallback) => {
  const index = process.argv.indexOf(name);

  return index === -1 ? fallback : resolve(process.argv[index + 1] ?? '');
};
const designDir = option('--design', join(root, '..', 'design'));
const outDir = option('--out', join(root, 'libs', 'project', 'basics-generated'));
const read = file => JSON.parse(readFileSync(file, 'utf8'));

// The upgrade note about the roles that a token file may leave out (issue 2716).
const ROLES_NOTE = '(upgrade notes, section 3.8.1, "Diagram roles")';

// The effective mail logo: the file the brand build wrote (the build-out's PNG, the one it generated from logo.full, or
// the starter's), else the build-out's libs/project/brand/assets/mail/logo.png, else the starter file.
function mailLogoSize() {
  for (const file of [
    join(outDir, 'brand', 'public', 'assets', 'brand', 'mail', 'logo.png'),
    join(root, 'libs', 'project', 'brand', 'assets', 'mail', 'logo.png'),
    join(root, 'apps', 'public', 'public', 'assets', 'brand', 'mail', 'logo.png'),
  ]) {
    if (existsSync(file)) {
      return pngSize(readFileSync(file));
    }
  }

  return null;
}

// All outputs as {absolute path: content}; pure apart from reading the two design files.
export function generate(base, pairs) {
  const themes = resolveThemes(base, pairs);
  const tokens = themes[0];

  return {
    resolved: tokens,
    themes,
    files: {
      [join(outDir, 'tokens.css')]: emitTokensCss(tokens, themes),
      [join(outDir, 'utilities.css')]: emitUtilitiesCss(tokens),
      [join(outDir, 'base.css')]: emitBaseCss(),
      [join(outDir, 'material-theme.scss')]: emitMaterialScss(tokens),
      [join(outDir, 'styleguide-data.json')]: emitStyleguideData(themes),
      [join(outDir, 'theme-swatches.json')]: emitThemeSwatches(themes),
      [join(outDir, 'layout-tokens.json')]: emitLayoutTokens(tokens),
      [join(designDir, 'tokens.report.md')]: emitReport(themes),
      [join(designDir, 'tokens.email.json')]: emitEmail(tokens, mailLogoSize()),
    },
  };
}

function main() {
  const [tokens, pairs, schema] = ['tokens.json', 'contrast-pairs.json', 'tokens.schema.json'].map(
    name => read(join(designDir, name)),
  );
  const errors = validate(tokens, pairs, schema);

  if (errors.length > 0) {
    process.stderr.write(
      `tokens: design sources are invalid (${errors.length}), nothing written\n`,
    );
    process.stderr.write(errors.map(e => `  ${e}\n`).join(''));
    process.exit(1);
  }

  let generated;

  try {
    generated = generate(tokens, pairs);
  } catch (error) {
    process.stderr.write(`tokens: ${error.message}, nothing written\n`);
    process.exit(1);
  }

  const defaulted = defaultedRoles(tokens);

  if (defaulted.length > 0) {
    process.stdout.write(
      `tokens: tokens.json leaves out ${defaulted.join(', ')}; the build takes the values of the starter for them ${ROLES_NOTE}\n`,
    );
  }

  const { themes, files } = generated;
  const changed = Object.entries(files).filter(
    ([file, content]) => !existsSync(file) || readFileSync(file, 'utf8') !== content,
  );
  const all = key => themes.flatMap(theme => theme[key]);
  const red = all('pairings').filter(p => !p.pass).length;
  const summary = `${themes.length} themes, pairings ${all('pairings').length}, corrected ${all('corrections').length}, red ${red}`;

  if (process.argv.includes('--check')) {
    if (changed.length > 0) {
      const names = changed.map(([file]) => relative(join(root, '..'), file));

      process.stderr.write(
        `generated tokens are stale (run yarn tokens:build): ${names.join(', ')}\n`,
      );
      process.exit(1);
    }

    process.stdout.write(`tokens: generated files are current (${summary})\n`);

    return;
  }

  mkdirSync(outDir, { recursive: true });
  changed.forEach(([file, content]) => writeFileSync(file, content));
  process.stdout.write(
    `tokens: ${changed.length} of ${Object.keys(files).length} files written (${summary})\n`,
  );
}

try {
  if (process.argv[1] && join(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main();
  }
} catch (error) {
  process.stderr.write(`tokens: build failed: ${error.message}\n`);
  process.exit(1);
}
