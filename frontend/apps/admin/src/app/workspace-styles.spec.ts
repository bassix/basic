/** @jest-environment node */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// jsdom does not evaluate media queries. Check both the global control rule and its emitted scale.
const styles = readFileSync(join(__dirname, '../styles.scss'), 'utf8').replace(/\s+/g, ' ');
const tokens = readFileSync(
  join(__dirname, '../../../../libs/project/basics-generated/tokens.css'),
  'utf8',
);

it('gives compact actions, fields and the hit labels of toggles 44px on phones and coarse pointers', () => {
  const media = '@media (width < theme(--breakpoint-md)), (pointer: coarse)';
  expect(styles).toContain(media);
  const touch = styles.slice(styles.indexOf(media));
  expect(touch).toContain(
    'bx-admin-layout .breadcrumbs a { @apply inline-flex min-h-admin-control',
  );
  const targets = touch.split(':is(#main, bx-dialog,')[1]?.split('}')[0] ?? '';
  for (const selector of [
    'button',
    'a[href]',
    'input:not(',
    'select',
    'textarea',
    "label:has(> input[type='checkbox'])",
    "label:has(> input[type='radio'])",
  ]) {
    expect(targets).toContain(selector);
  }
  expect(targets).toContain('@apply min-h-admin-control-small min-w-admin-control-small');
  const md = /--breakpoint-md: ([^;]+);/.exec(tokens)?.[1];
  for (const query of [`width < ${md}`, 'pointer: coarse']) {
    const block = tokens.split(`@media (${query})`)[1]?.split('}')[0];
    expect(block).toContain('--bx-layout-admin-control-small: 2.75rem;');
  }
});

it('uses the dense scale and admin surface roles for cards and tables', () => {
  expect(styles).toMatch(
    /bx-card > \.card,[^{]+bx-table \.scroll [^{]*\{ @apply [^;]*bg-admin-card/,
  );
  expect(styles).toMatch(/bx-card \.heading [^{]*\{ @apply text-dense-section;/);
  expect(styles).toMatch(/bx-table table [^{]*\{ @apply text-dense-table;/);
});
