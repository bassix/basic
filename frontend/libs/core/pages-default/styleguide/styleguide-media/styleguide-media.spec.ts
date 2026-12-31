import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { ImageCarousel } from '@basic/components';
import { provideTranslocoScope } from '@jsverse/transloco';

import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideMedia } from './styleguide-media';

describe('StyleguideMedia', () => {
  it('supplies five mixed-ratio images whose metadata matches their actual SVG geometry', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideCoreTexts(), provideTranslocoScope(STYLEGUIDE_SCOPE)],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(StyleguideMedia);
    await settle(fixture);
    const carousel = fixture.debugElement
      .query(By.css('[data-fixture="five"]'))
      .query(By.directive(ImageCarousel)).componentInstance as ImageCarousel;
    const images = carousel.images();
    expect(images).toHaveLength(5);
    const dimensions = images.map(image => {
      expect(image.variants).toHaveLength(1);
      const variant = image.variants[0];
      if (!variant) throw new Error('Missing carousel fixture variant');
      const source = readFileSync(join(process.cwd(), variant.url.slice(1)), 'utf8');
      const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
      expect(svg.getAttribute('width')).toBe(String(variant.width));
      expect(svg.getAttribute('height')).toBe(String(variant.height));
      expect(svg.getAttribute('viewBox')).toBe(`0 0 ${variant.width} ${variant.height}`);
      return [variant.width, variant.height];
    });
    expect(dimensions).toEqual([
      [800, 800],
      [1600, 900],
      [800, 1200],
      [800, 800],
      [1600, 900],
    ]);
  });
});
