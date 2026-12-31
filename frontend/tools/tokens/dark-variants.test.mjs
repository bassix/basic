import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { URL } from 'node:url';

import { deadDarkUtilities } from '../dark-apply.mjs';

import { compileFixture } from './compile-fixture.mjs';

const tokens = JSON.parse(
  readFileSync(new URL('../../../design/tokens.default.json', import.meta.url)),
);

it('compiles plain, pseudo-element and details dark variants before the guard classifies them', async () => {
  const source = `
.plain { @apply dark:bg-primary; }
.nested { &::before { @apply dark:bg-primary; } }
.element { @apply dark:before:bg-primary; }
details { @apply dark:bg-primary; }
details[open] { @apply dark:bg-primary; }
details { &::before { @apply dark:bg-primary; } }
.reversed { @apply before:dark:bg-primary; }
`;
  const css = await compileFixture(tokens, [], source);

  assert.match(css, /\.plain:where\(/);
  assert.match(css, /\.nested::before:where\(/);
  assert.match(css, /\.element:where\([^\n]+\)::before/);
  assert.match(css, /details:where\(/);
  assert.match(css, /details\[open\]:where\(/);
  assert.match(css, /details::before:where\(/);
  // Lowering a nested dark variant after before: drops the invalid pseudo-element out of :is().
  assert.match(css, /:is\(\):where\(/);
  assert.deepEqual(
    deadDarkUtilities(source).map(({ line }) => line),
    [3, 7, 8],
  );
});

it('respects at-root selectors while keeping explicit parent references and pseudo-element targets', async () => {
  const source = `
.a::before {
  @at-root .valid { @apply dark:bg-primary; }
  @at-root { .block { @apply dark:bg-primary; } }
  @at-root & { @apply dark:bg-primary; }
  @at-root { & { @apply dark:bg-primary; } }
  @at-root .own::after { @apply dark:bg-primary; }
  @at-root (with: rule) { @apply dark:bg-primary; }
  @at-root (without: media) { @apply dark:bg-primary; }
}
`;
  const css = await compileFixture(tokens, [], source);

  assert.match(css, /\.valid:where\(/);
  assert.match(css, /\.block:where\(/);
  assert.doesNotMatch(css, /\.a::before \.valid/);
  assert.match(css, /\.a::before:where\(/);
  assert.match(css, /\.own::after:where\(/);
  assert.deepEqual(
    deadDarkUtilities(source).map(({ line }) => line),
    [5, 6, 7, 8, 9],
  );
});

it('rejects uppercase and mixed-case pseudo-elements that compile before the dark condition', async () => {
  const source = `
.upper::BEFORE { @apply dark:bg-primary; }
.mixed:aFtEr { @apply dark:bg-primary; }
.placeholder::PlaceHolder { @apply dark:bg-primary; }
`;
  const css = await compileFixture(tokens, [], source);

  assert.match(css, /\.upper::BEFORE:where\(/);
  assert.match(css, /\.mixed:aFtEr:where\(/);
  assert.match(css, /\.placeholder::PlaceHolder:where\(/);
  assert.deepEqual(
    deadDarkUtilities(source).map(({ line }) => line),
    [2, 3, 4],
  );
});
