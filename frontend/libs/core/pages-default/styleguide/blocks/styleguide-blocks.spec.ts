import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  BLOCK_SAMPLE_ASSETS,
  BUNDLED_BLOCK_SAMPLE_ASSETS,
  BlockSamples,
  provideBlockComponents,
  TextBlock,
  ThemeService,
} from '@basic/components';
import { provideTranslocoScope } from '@jsverse/transloco';

import { TEST_BLOCK_SAMPLE_ASSETS } from '../../../testing/block-sample-assets';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideBlocks } from './styleguide-blocks';

@Component({
  imports: [StyleguideBlocks],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-blocks />',
})
class Host {}

describe('StyleguideBlocks', () => {
  it('renders every named type in both actual schemes with descriptions and collapsible variants, sharing the editor catalogue', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideCoreTexts(),
        provideBlockComponents({ 'x-demo': TextBlock }),
        { provide: BLOCK_SAMPLE_ASSETS, useValue: TEST_BLOCK_SAMPLE_ASSETS },
      ],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(Host);
    await settle(fixture);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const samples = TestBed.inject(BlockSamples).samples('en');
    const sections = root.querySelectorAll('bx-styleguide-section > section');
    expect(sections).toHaveLength(9);
    const width = root.querySelector('#blocks-width [data-scheme="light"]');
    expect(
      Array.from(width?.querySelectorAll('bx-blocks > section') ?? [], item =>
        item.getAttribute('data-span'),
      ),
    ).toEqual(['wide', 'wide', 'column']);
    for (const [index, sample] of samples.entries()) {
      const section = sections[index];
      expect(section?.id).toBe(sample.type === 'text' ? 'blocks' : `blocks-${sample.type}`);
      expect(section?.querySelectorAll('bx-blocks > section')).toHaveLength(2);
      expect(section?.querySelector('[data-scheme="light"] bx-blocks')).not.toBeNull();
      expect(section?.querySelector('[data-scheme="dark"] bx-blocks')).not.toBeNull();
      expect(section?.querySelector('details code')?.textContent).toContain(sample.type);
      for (const variant of sample.variants) {
        expect(section?.querySelector('details code')?.textContent).toContain(variant);
      }
    }
    expect(root.textContent).not.toMatch(/styleguide\.|admin\.|blockExamples\./);
    expect(root.textContent).toContain('Visit our workshop');
    expect(root.textContent).toContain('Alex Morgan');
    expect(root.querySelector('bx-embed-block iframe')).toBeNull();
    expect(root.querySelectorAll('bx-embed-block .frame')).toHaveLength(2);
    expect(
      Array.from(root.querySelectorAll('bx-embed-block .fallback'), link =>
        link.getAttribute('href'),
      ),
    ).toEqual([TEST_BLOCK_SAMPLE_ASSETS.film, TEST_BLOCK_SAMPLE_ASSETS.film]);
    expect(root.querySelector('bx-image-block img')?.getAttribute('src')).toBe(
      TEST_BLOCK_SAMPLE_ASSETS.photos[0].variants[0]?.url,
    );
    expect(
      Array.from(root.querySelectorAll('#blocks-gallery [data-scheme="light"] .images img')).map(
        image => image.getAttribute('src'),
      ),
    ).toEqual(TEST_BLOCK_SAMPLE_ASSETS.photos.map(photo => photo.variants[0]?.url));
    expect(root.querySelectorAll('section[data-block="x-demo"]')).toHaveLength(2);
    const theme = TestBed.inject(ThemeService);
    for (const pageScheme of ['dark', 'light'] as const) {
      theme.chooseScheme(pageScheme);
      await settle(fixture);
      for (const scheme of ['light', 'dark'] as const) {
        const photos =
          scheme === 'dark' ? TEST_BLOCK_SAMPLE_ASSETS.darkPhotos : TEST_BLOCK_SAMPLE_ASSETS.photos;
        for (const type of ['image', 'textImage', 'gallery']) {
          const specimen = root.querySelector(`#blocks-${type} [data-scheme="${scheme}"]`);
          const expected = type === 'gallery' ? photos : photos?.slice(0, 1);
          expect(
            Array.from(specimen?.querySelectorAll('picture img') ?? [], image =>
              image.getAttribute('src'),
            ),
          ).toEqual(expected?.map(photo => photo.variants[0]?.url));
          expect(specimen?.querySelector('source[media]')).toBeNull();
        }
      }
      expect(theme.choice()).toBe(pageScheme);
      expect(theme.scheme()).toBe(pageScheme);
    }
    const frames = Array.from(
      root.querySelectorAll('bx-block-preview-frame:not([data-width="available"])'),
    );
    expect(frames).toHaveLength(samples.length * 2);
    expect(frames.map(frame => frame.getAttribute('data-width'))).toEqual(
      Array(frames.length).fill('390'),
    );
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('bx-button-group button'));
    expect(buttons.map(button => button.textContent?.trim())).toEqual(['390', '1024', '1440']);
    expect(buttons.map(button => button.getAttribute('aria-pressed'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    for (const width of [390, 1024, 1440]) {
      const button = buttons.find(button => button.textContent?.trim() === String(width));
      expect(button).toBeDefined();
      button?.click();
      await settle(fixture);
      expect(button?.getAttribute('aria-pressed')).toBe('true');
      expect(frames.map(frame => frame.getAttribute('data-width'))).toEqual(
        Array(frames.length).fill(String(width)),
      );
    }
  });

  it('uses the bundled samples in both the style guide and root catalogue when no custom assets are supplied', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideCoreTexts(),
        { provide: BLOCK_SAMPLE_ASSETS, useValue: null },
      ],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(Host);
    await settle(fixture);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    for (const scheme of ['light', 'dark']) {
      const images = root.querySelectorAll<HTMLImageElement>(
        `#blocks-image [data-scheme="${scheme}"] img`,
      );
      const gallery = root.querySelectorAll<HTMLImageElement>(
        `#blocks-gallery [data-scheme="${scheme}"] .images img`,
      );
      expect(images).toHaveLength(1);
      expect(gallery).toHaveLength(3);
      expect(new Set(Array.from(gallery, image => image.getAttribute('src'))).size).toBe(3);
      const suffix = scheme === 'dark' ? '-dark' : '';
      expect(Array.from(images, image => image.getAttribute('src'))).toEqual([
        `assets/block-samples/entrance${suffix}.svg`,
      ]);
      expect(Array.from(gallery, image => image.getAttribute('src'))).toEqual(
        ['entrance', 'workbench', 'chair'].map(name => `assets/block-samples/${name}${suffix}.svg`),
      );
      for (const image of [...images, ...gallery]) {
        expect(image.getAttribute('alt')).not.toBe('');
        expect(image.getAttribute('width')).toBe('1200');
        expect(image.getAttribute('height')).toBe('800');
      }
    }
    expect(root.querySelectorAll('bx-text-image-block img')).toHaveLength(2);
    expect(root.querySelector('bx-embed-block iframe')).toBeNull();
    expect(root.querySelectorAll('bx-embed-block .frame')).toHaveLength(2);
    expect(
      Array.from(root.querySelectorAll('bx-embed-block .fallback'), link =>
        link.getAttribute('href'),
      ),
    ).toEqual([BUNDLED_BLOCK_SAMPLE_ASSETS.film, BUNDLED_BLOCK_SAMPLE_ASSETS.film]);
    expect(root.querySelectorAll('bx-embed-block video')).toHaveLength(2);
    expect(TestBed.inject(BLOCK_SAMPLE_ASSETS)).toBeNull();
    expect(
      TestBed.inject(BlockSamples)
        .samples('en')
        .filter(sample => ['image', 'gallery', 'textImage', 'embed'].includes(sample.type))
        .map(sample => sample.available),
    ).toEqual([true, true, true, true]);
  });
});
