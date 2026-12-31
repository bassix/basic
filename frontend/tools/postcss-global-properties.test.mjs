import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createRequire } from 'node:module';
import { it } from 'node:test';
import { gzipSync } from 'node:zlib';

import { optimize } from '@tailwindcss/node';
import tailwind from '@tailwindcss/postcss';
import { compileSheet, encodePlan } from 'beasties/compiler';
import { createProcessor } from 'beasties/runtime';
import postcss from 'postcss';

import { inlineCriticalCss } from '../node_modules/@angular/build/src/utils/index-file/inline-critical-css.js';

import { globalPropertyStyle, inlineGlobalProperties } from './inline-global-properties.mjs';
import { checkInlineProperties } from './layer-order.mjs';

const require = createRequire(import.meta.url);
const globalProperties = require('./postcss-global-properties.cjs');
const theme = require.resolve('tailwindcss/theme.css');
const rules =
  '.example { @apply rotate-6 shadow-md blur-sm bg-linear-120 from-blue-500 to-red-500; }';
const compile = (css, global = false, optimize = false) =>
  postcss([tailwind({ optimize }), globalProperties()]).process(css, {
    from: global ? `${process.cwd()}/apps/public/src/styles.scss` : `${process.cwd()}/s1.css`,
  });

it('accepts local radial mask variables with the complete inline registry', async () => {
  const component = await compile(
    `@reference "${theme}"; .mask { @apply mask-radial-from-30% mask-radial-to-70%; }`,
  );
  assert.match(component.css, /var\(--tw-mask-radial-stops\)/);
  const html = inlineGlobalProperties(`<html><head><style>${component.css}</style></head></html>`);
  assert.doesNotThrow(() => checkInlineProperties(html));
});

it('accepts every unregistered variable read in the complete Tailwind class list', async t => {
  const { properties, root } = await globalProperties.registrations();
  const reads = new Set();
  root.walkDecls(declaration => {
    for (const [, name] of declaration.value.matchAll(/\bvar\(\s*(--tw-[\w-]+)/g)) reads.add(name);
  });
  assert.ok(reads.has('--tw-mask-radial-stops'));
  const unregistered = [...reads].filter(name => !properties.has(name)).sort();
  t.diagnostic(`${unregistered.length} unregistered Tailwind names: ${unregistered.join(', ')}`);
  for (const name of unregistered) {
    assert.deepEqual(checkInlineProperties(`<style>.x { --value: var(${name}); }</style>`), {
      registered: 0,
      reads: 1,
    });
  }
});

it('emits Tailwind registrations and fallback once globally and keeps component declarations identical', async () => {
  const source = `@reference "${theme}"; ${rules}`;
  const before = await postcss([tailwind({ optimize: false })]).process(source, {
    from: `${process.cwd()}/s1.css`,
  });
  const component = await compile(source);
  const global = await compile(`@layer theme, base, components, utilities; ${source}`, true);
  const definitions = new Map();
  global.root.walkAtRules('property', rule => {
    assert.equal(definitions.has(rule.params), false, rule.params);
    definitions.set(rule.params, rule.toString());
  });
  assert.ok(definitions.has('--tw-gradient-stops'));
  assert.ok(definitions.has('--tw-backdrop-blur'));
  assert.match(global.css, /@layer properties\s*\{/);
  assert.doesNotMatch(component.css, /@property|@layer properties|bx-global-properties/);
  const declarations = root => {
    const values = [];
    root.walkRules(rule => {
      if (rule.selector !== '.example') return;
      rule.walkDecls(declaration => values.push([declaration.prop, declaration.value]));
    });
    return values;
  };
  assert.deepEqual(declarations(component.root), declarations(before.root));
  before.root.walkAtRules('property', rule => assert.ok(definitions.has(rule.params), rule.params));
});

it('retains project registrations and refuses an unknown Tailwind property', async () => {
  const project = await compile(
    '@property --project-count { syntax: "<integer>"; inherits: false; initial-value: 0; }',
  );
  assert.match(project.css, /@property --project-count/);
  await assert.rejects(
    compile('@property --tw-unknown { syntax: "*"; inherits: false; }'),
    /Global Tailwind registration differs/,
  );
});

it('keeps charset discovery before the complete registry and preserves the CSP nonce placeholder', () => {
  const html = inlineGlobalProperties(
    '<html><head><style>.x{color:red}</style><meta charset="utf-8" /></head></html>',
  );
  assert.ok(html.indexOf('<meta charset=') < html.indexOf('<style'));
  assert.ok(html.indexOf('<meta charset=') < 1024);
  assert.match(html, /id="bx-global-properties" nonce="__CSP_NONCE__"/);
  assert.ok(html.indexOf('@property --tw-border-style') < html.indexOf('.x{'));
  assert.throws(() => inlineGlobalProperties('<html></html>'), /without a document head/);
});

it('also handles optimized production output and pseudo-element registrations', async () => {
  const component = await compile(
    `@reference "${theme}"; .x { @apply before:block shadow-md; }`,
    false,
    true,
  );
  assert.doesNotMatch(component.css, /@property|@layer properties/);
  assert.match(component.css, /--tw-content/);
  const global = await compile('@layer theme, base, components, utilities;', true, true);
  assert.match(global.css, /@property --tw-content/);
  assert.ok(global.css.indexOf('@layer properties;') < global.css.indexOf('@layer theme'));
});

it('keeps the complete registry before component styles in CSR and SSR critical HTML', async t => {
  const global = await compile(
    '@layer theme, base, components, utilities; .cell { @apply border-b; }',
    true,
    true,
  );
  const href = '/styles.css';
  const html = inlineGlobalProperties(
    [
      `<html><head><link rel="stylesheet" href="${href}">`,
      '<style>.cell{border-style:var(--tw-border-style)}</style></head>',
      '<body><table><tr><td class="cell">Mobile</td></tr></table></body></html>',
    ].join(''),
  );
  const csr = await inlineCriticalCss(html, '/', undefined, true, async () => global.css);
  assert.deepEqual(csr.errors, []);
  const plan = encodePlan(compileSheet(global.css, { href }));
  const ssr = createProcessor([plan], { preload: 'media-script', nonce: 'test' }).process(html);
  const definitions = css => {
    const properties = new Map();
    postcss.parse(css).walkAtRules('property', rule => {
      assert.equal(properties.has(rule.params), false, rule.params);
      properties.set(
        rule.params,
        Object.fromEntries(rule.nodes.map(decl => [decl.prop, decl.value])),
      );
    });
    return properties;
  };
  const expected = definitions(optimize(global.css, { minify: true }).code);
  assert.ok(expected.has('--tw-border-style'));
  for (const [mode, output] of [
    ['CSR', csr.content],
    ['SSR', ssr],
  ]) {
    const first = /<style\b[^>]*>([\s\S]*?)<\/style>/.exec(output)?.[1];
    assert.ok(first, `${mode}: critical CSS must precede the component style`);
    const actual = definitions(first);
    assert.equal(actual.size, expected.size, mode);
    for (const [name, definition] of expected)
      assert.deepEqual(actual.get(name), definition, `${mode}: ${name}`);
    assert.ok(output.indexOf('@property --tw-border-style') < output.indexOf('.cell{'), mode);
    assert.match(output, /media="print"/, mode);
  }
  const registry = [];
  postcss
    .parse(/<style\b[^>]*>([\s\S]*?)<\/style>/.exec(ssr)[1])
    .walkAtRules('property', rule => registry.push(rule.toString()));
  t.diagnostic(
    `Critical registry: ${expected.size} registrations, ${Buffer.byteLength(registry.join(''))} UTF-8 bytes before compression.`,
  );
  t.diagnostic(
    `Inline head style: ${Buffer.byteLength(globalPropertyStyle)} bytes raw, ${gzipSync(globalPropertyStyle).length} bytes gzip.`,
  );
});
