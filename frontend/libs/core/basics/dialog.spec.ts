import { join } from 'node:path';

import { compile } from 'sass';

describe('dialog actions', () => {
  it('gives a wrapper element in the footer a wrapping row with the token gap, but not a button itself', () => {
    const css = compile(join(__dirname, '_dialog.scss')).css;

    expect(css).toContain('[dialog-actions]:not(bx-button, button, a)');
    expect(css).toContain('display: flex');
    expect(css).toContain('flex-wrap: wrap');
    expect(css).toContain('gap: calc(var(--bx-space-unit) * 3)');
  });
});
