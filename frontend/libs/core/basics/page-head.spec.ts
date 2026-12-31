import { join } from 'node:path';

import { compile } from 'sass';

describe('page head hero picture', () => {
  const css = compile(join(__dirname, '_page-head.scss')).css;

  it('reaches a plain img[hero] and the img of a picture[hero] with the cap of the head', () => {
    expect(css).toContain(':where(bx-page-head img[hero], bx-page-head picture[hero] > img)');
    expect(css).toContain('max-height: var(--bx-head-media-max-height, none)');
    expect(css).toContain('object-fit: var(--bx-head-media-fit, fill)');
    expect(css).toContain('aspect-ratio: var(--bx-head-media-ratio, auto)');
  });

  it('is neutral: no specificity, and the fallbacks are the initial values of the properties', () => {
    expect(css).toContain(':where(');
    expect(css).not.toMatch(/!important/);
  });

  it('reserves rounded stacked teaser widths independently of responsive source selection', () => {
    const rules = css.replace(/\s+/g, ' ');
    const image = '[data-media-frame=rounded] bx-blog-teaser[hero] img';
    const width = 'width: min(100%, var(--bx-head-media-max-height) * var(--bx-image-ratio));';

    // This width must outrank the shared rounded-image rule's intrinsic auto width below it. The same selectors
    // that reserve the natural ratio own the width, so beside images retain their crop above each breakpoint.
    expect(rules).toContain(
      `bx-page-head[data-media-stacked=compact]:not([data-media=beside])${image} { ${width} }`,
    );
    for (const breakpoint of ['md', 'lg']) {
      const override = breakpoint === 'lg' ? '[data-media-breakpoint=lg]' : '';
      const head = `bx-page-head[data-media-stacked=compact][data-media=beside]${override}`;
      const ratio = `${head} bx-blog-teaser[hero] img { aspect-ratio: auto var(--bx-image-ratio); }`;
      expect(rules).toContain(
        `@media (width < theme(--breakpoint-${breakpoint})) { ${ratio} ${head}${image} { ${width} } }`,
      );
    }
  });
});
