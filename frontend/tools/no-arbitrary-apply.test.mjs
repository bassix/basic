// Tests of bin/tests/no-arbitrary-apply.sh (R-93-03): arbitrary values in @apply are red, clean files are green.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { tempBase } from './temp-base.mjs';

const script = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'bin',
  'tests',
  'no-arbitrary-apply.sh',
);

function check(files) {
  const root = mkdtempSync(join(tempBase(), 'apply-'));

  try {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), content);
    }

    return spawnSync('bash', [script, root], { encoding: 'utf8' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('no-arbitrary-apply.sh', () => {
  it('passes on the real workspace', () => {
    const result = spawnSync('bash', [script], { encoding: 'utf8' });

    assert.equal(result.status, 0, result.stderr);
  });

  it('is green for a clean stylesheet and ignores brackets outside @apply and generated files', () => {
    const result = check({
      'libs/a/clean.scss':
        ':host {\n  @apply flex gap-4 text-on-surface;\n\n  a[href] {\n    @apply underline;\n  }\n}\n',
      'libs/project/basics-generated/x.scss': '.x { @apply p-[1px]; }\n',
    });

    assert.equal(result.status, 0, result.stderr);
  });

  it('is red for p-[13px] and bg-[#fff] and names file and line', () => {
    const result = check({
      'apps/public/bad.scss': ':host {\n  @apply p-[13px];\n  @apply flex bg-[#fff] gap-2;\n}\n',
    });

    assert.equal(result.status, 1);
    assert.match(result.stderr, /apps\/public\/bad\.scss:2: .*p-\[13px\]/);
    assert.match(result.stderr, /apps\/public\/bad\.scss:3: .*bg-\[#fff\]/);
  });

  it('is red for an arbitrary value on a continuation line of a multi-line @apply', () => {
    const result = check({ 'libs/b/multi.scss': ':host {\n  @apply flex\n    w-[3px];\n}\n' });

    assert.equal(result.status, 1);
    assert.match(result.stderr, /libs\/b\/multi\.scss:3:/);
  });

  it('accepts parenthesis references to tokens, including typed and responsive utilities', () => {
    const result = check({
      'libs/a/tokens.scss': [
        '.a { @apply bg-(--bx-card) md:text-(length:--bx-type-headline-1-size); }',
        '.b { @apply grid-cols-(--footer-details); }',
      ].join('\n'),
    });

    assert.equal(result.status, 0, result.stderr);
  });

  for (const value of [
    'bg-(red)',
    'w-(13px)',
    'opacity-(0.5)',
    'text-(length:2rem)',
    'w-(calc(2rem+1px))',
  ]) {
    it(`rejects the parenthesis literal ${value}`, () => {
      const result = check({ 'libs/a/literal.scss': `.a {\n  @apply flex\n    ${value};\n}` });

      assert.equal(result.status, 1);
      assert.match(result.stderr, /libs\/a\/literal\.scss:3:/);
    });
  }

  it('ignores commented examples and selectors, but checks statements sharing a line', () => {
    const result = check({
      'libs/a/comments.scss': [
        '// @apply w-(13px);',
        '/* @apply bg-(red); */',
        ':host([data-example="(literal)"]) { @apply flex; }',
      ].join('\n'),
    });
    const bad = check({
      'libs/a/shared line.scss': '.a { @apply flex; } .b { @apply bg-(red); }',
    });

    assert.equal(result.status, 0, result.stderr);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /libs\/a\/shared line\.scss:1:/);
  });

  it('allows dark on elements, including details, and dark before pseudo-element variants', () => {
    const result = check({
      'libs/a/dark.scss': [
        '.a { @apply dark:bg-primary dark:before:bg-primary; }',
        'details[open] { @apply hover:dark:bg-primary; }',
        '.a::before { .child { @apply dark:text-primary; } }',
        '.a::before { & + .sibling { @apply dark:text-primary; } }',
        'my-element::part(label) { @apply dark:text-primary; }',
        '// .a::before { @apply dark:bg-primary; }',
      ].join('\n'),
    });

    assert.equal(result.status, 0, result.stderr);
  });

  it('rejects dark after a pseudo-element, with a precise continuation line and remedy', () => {
    const result = check({
      'libs/a/dead.scss': [
        '.a { &::before { @apply block',
        '  dark:bg-primary; } }',
        'details { &:after { &:hover { @apply dark:bg-primary; } } }',
        '.a { @apply before:dark:bg-primary; }',
        '.a::before, .b { @media (width > 20rem) { @apply dark:bg-primary; } }',
      ].join('\n'),
    });

    assert.equal(result.status, 1);
    for (const line of [2, 3, 4, 5]) {
      assert.match(result.stderr, new RegExp(`libs/a/dead\\.scss:${line}: dead dark:`));
    }
    assert.match(result.stderr, /project\.colors role or dark:before:/);
  });
});
