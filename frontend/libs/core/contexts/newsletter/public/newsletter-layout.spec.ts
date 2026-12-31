import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('newsletter section layout', () => {
  it('keeps desktop words intact while allowing long mobile headings to hyphenate', () => {
    const css = readFileSync(join(__dirname, 'newsletter-section.scss'), 'utf8');
    // At 1024 px the Dutch heading otherwise splits “nieuwsbrief” across the two-column intro.
    expect(css).toContain('hyphens-auto wrap-anywhere text-heading md:hyphens-manual');
  });

  // jsdom measures nothing: the container must be the unpadded host (a padded box measured 880 px at 1024, one column)
  it('switches to two columns by the width of the host, not of the padded box', () => {
    const css = readFileSync(join(__dirname, 'newsletter-section.scss'), 'utf8');
    const host = css.slice(css.indexOf(':host {'), css.indexOf('section {'));
    const box = css.slice(css.indexOf('section {'), css.indexOf('.inner'));

    expect(host).toContain('@container/newsletter');
    expect(box).not.toContain('@container');
  });
});
