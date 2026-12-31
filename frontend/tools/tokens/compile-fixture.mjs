// Compile a token fixture through the component pipeline: Sass, Tailwind and CSS nesting lowering.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { URL, fileURLToPath } from 'node:url';

import tailwind from '@tailwindcss/postcss';
import postcss from 'postcss';
import { compileString } from 'sass';

import { generate } from './build.mjs';

const { transform } = createRequire(import.meta.resolve('@angular/build'))('esbuild');

export async function compileFixture(tokens, pairs, scss) {
  // Tailwind resolves base.css's package imports from the fixture, so keep it under frontend for workspace resolution.
  const base = fileURLToPath(new URL('../../tmp/tools-test/', import.meta.url));
  mkdirSync(base, { recursive: true });
  const directory = mkdtempSync(join(base, 'project-colors-'));

  try {
    for (const [path, content] of Object.entries(generate(tokens, pairs).files)) {
      if (path.endsWith('.css')) writeFileSync(join(directory, basename(path)), content);
    }
    const source = `@reference "${join(directory, 'base.css')}";\n${scss}`;
    const expanded = compileString(source).css;
    const result = await postcss([tailwind()]).process(expanded, {
      from: join(directory, 'component.css'),
    });
    const lowered = await transform(result.css, {
      loader: 'css',
      supported: { nesting: false },
    });

    return lowered.code;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
