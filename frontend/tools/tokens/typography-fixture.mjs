// Compile each real public shell stylesheet against one opt-in configuration without changing project files.
// E2E serves this CSS at the shell's global stylesheet URL; all component styles and application code stay real.
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { URL, fileURLToPath } from 'node:url';

import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { compile } from 'sass';

import { generate } from './build.mjs';
import { validate } from './check.mjs';

const frontend = fileURLToPath(new URL('../..', import.meta.url));
const read = path => JSON.parse(readFileSync(path, 'utf8'));

async function typographyFixtureCss(app) {
  if (!['public', 'admin'].includes(app)) throw new Error(`Unknown shell: ${app}`);
  const design = join(frontend, '../design');
  const tokens = {
    ...read(join(design, 'tokens.json')),
    ...read(join(frontend, 'e2e/fixtures/typography-antialiased.json')),
  };
  const pairs = read(join(design, 'contrast-pairs.json'));
  const errors = validate(tokens, pairs, read(join(design, 'tokens.schema.json')));
  if (errors.length) throw new Error(errors.join('\n'));
  const files = Object.fromEntries(
    Object.entries(generate(tokens, pairs).files).map(([path, css]) => [basename(path), css]),
  );
  const basics = postcss.parse(files['base.css']);
  basics.walkAtRules('import', rule => {
    const name = rule.params.replaceAll('"', '');
    if (name === './tokens.css' || name === './utilities.css') {
      rule.replaceWith(postcss.parse(files[basename(name)]).nodes);
    }
  });
  const path = join(frontend, `apps/${app}/src/styles.scss`);
  const css = postcss.parse(
    compile(path, {
      loadPaths: [join(frontend, 'node_modules')],
      quietDeps: true,
    }).css,
  );
  let imports = 0;
  css.walkAtRules('import', rule => {
    if (!/['"]\.\.\/\.\.\/\.\.\/libs\/project\/basics-generated\/base\.css['"]/.test(rule.params))
      return;
    rule.replaceWith(basics.clone().nodes);
    imports += 1;
  });
  if (imports !== 1)
    throw new Error(`${app} must load the shared generated stylesheet exactly once`);
  return (await postcss([tailwind()]).process(css.toString(), { from: path })).css;
}

process.stdout.write(await typographyFixtureCss(process.argv[2]));
