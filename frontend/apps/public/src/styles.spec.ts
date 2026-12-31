/** @jest-environment node */
import { join } from 'node:path';

import { parse } from 'postcss';
import { compile } from 'sass';

describe('public text wrapping', () => {
  const prose = [
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    '[role=heading]',
    'p',
    'li',
    'figcaption',
    'blockquote',
    'address',
    'dt',
    'dd',
  ];
  const css = parse(
    compile(join(__dirname, 'styles.scss'), {
      loadPaths: [join(__dirname, '../../../node_modules')],
    }).css,
  );

  it('resets technical text at every width and lets table prose inherit the cell policy', () => {
    const resets: string[] = [];
    const inherited: string[] = [];
    css.walkDecls('overflow-wrap', declaration => {
      const rule = declaration.parent;
      if (rule?.type !== 'rule') return;
      if (declaration.value === 'normal') {
        expect(rule.parent?.type).toBe('root');
        resets.push(...rule.selectors);
      } else if (declaration.value === 'inherit') {
        expect(rule.parent?.type).toBe('root');
        inherited.push(...rule.selectors);
      }
    });

    expect(resets).toEqual(['table', 'pre', 'code', 'kbd'].map(tag => `bx-rich-text .body ${tag}`));
    expect(inherited).toEqual(
      ['table', 'pre', 'code', 'kbd'].flatMap(tag =>
        prose.map(child => `bx-rich-text .body ${tag} ${child}`),
      ),
    );
  });

  it('wraps page heads, teaser titles and block prose below sm without font or language conditions', () => {
    const selectors: string[] = [];
    css.walkDecls('overflow-wrap', declaration => {
      if (declaration.value !== 'anywhere') return;
      const rule = declaration.parent;
      if (rule?.type !== 'rule') return;
      expect(rule.parent?.type).toBe('atrule');
      if (rule.parent?.type === 'atrule') expect(rule.parent.params).toBe('(width < 40rem)');
      selectors.push(...rule.selectors);
    });

    expect(selectors).toEqual(
      ['main', 'bx-rich-text .body'].flatMap(container => prose.map(tag => `${container} ${tag}`)),
    );
  });
});
