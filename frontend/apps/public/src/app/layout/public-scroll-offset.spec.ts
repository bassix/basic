import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';

import { publicScrollOffset } from './public-scroll-offset';

describe('fragment scrolling with shell parts', () => {
  it.each([
    '<bx-public-header><header></header></bx-public-header>',
    '<bx-project-header><header></header></bx-project-header>',
    '<bx-project-header><div role="banner"></div></bx-project-header>',
  ])('clears the rendered banner and sticky bar: %s', markup => {
    const document = TestBed.inject(DOCUMENT);
    const shell = document.createElement('bx-public-shell');
    const bar = document.createElement('div');
    const bannerHeight = 80;
    const barHeight = 40;

    shell.innerHTML = markup;
    bar.setAttribute('data-sticky-offset', '');
    document.body.append(shell, bar);
    const banner = shell.querySelector('header, [role="banner"]');

    if (banner === null) throw new Error('Fixture banner missing');
    jest
      .spyOn(banner, 'getBoundingClientRect')
      .mockReturnValue({ height: bannerHeight } as DOMRect);
    jest.spyOn(bar, 'getBoundingClientRect').mockReturnValue({ height: barHeight } as DOMRect);
    try {
      expect(publicScrollOffset(document)).toEqual([0, bannerHeight + barHeight]);
      bar.remove();
      expect(publicScrollOffset(document)).toEqual([0, bannerHeight]);
      shell.remove();
      expect(publicScrollOffset(document)).toEqual([0, 0]);
    } finally {
      shell.remove();
      bar.remove();
    }
  });
});
