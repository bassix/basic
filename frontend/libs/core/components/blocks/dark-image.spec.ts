import { type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { polyfillDialog } from '../../testing/dialog';
import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';
import { ThemeService } from '../theme-toggle/theme-service';

import { type BlockComponent, type BlockImage, type PublicBlock } from './block';
import { GalleryBlock } from './gallery-block';
import { ImageBlock } from './image-block';
import { TextImageBlock } from './text-image-block';

const LIGHT: BlockImage = {
  alt: 'Shared <b>description</b>',
  variants: [{ url: '/media/light.webp', width: 480, height: 320, mime: 'image/webp' }],
};
const DARK: BlockImage = {
  alt: 'Unused dark metadata',
  variants: [{ url: '/media/dark.webp', width: 800, height: 600, mime: 'image/webp' }],
};

function block(type: string, dark: BlockImage | null): PublicBlock {
  const image = { media: LIGHT, darkMedia: dark };
  return {
    id: 'paired',
    type,
    fields:
      type === 'gallery' ? { images: [image, image] } : { ...image, body: { html: '<p>Text</p>' } },
  };
}

beforeAll(() => polyfillDialog());

describe.each<[string, Type<BlockComponent>]>([
  ['image', ImageBlock],
  ['textImage', TextImageBlock],
  ['gallery', GalleryBlock],
])('%s dark image', (type, component) => {
  it('uses a system source and follows manual switches with shared alt and an unchanged reserved box', async () => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
    await useLanguage();
    const theme = TestBed.inject(ThemeService);
    theme.chooseScheme('system');
    const fixture = TestBed.createComponent(component);
    fixture.componentRef.setInput('block', block(type, DARK));
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const image = find<HTMLImageElement>(root, 'img');
    const darkSource = find(root, 'source[media]');
    expect(darkSource.getAttribute('media')).toBe('(prefers-color-scheme: dark)');
    expect(darkSource.getAttribute('srcset')).toBe('/media/dark.webp 800w');
    expect(image.alt).toBe(LIGHT.alt);
    expect(root.querySelector('b')).toBeNull();

    for (const scheme of ['dark', 'light', 'dark'] as const) {
      theme.chooseScheme(scheme);
      await settle(fixture);
      expect(image.getAttribute('src')).toBe(`/media/${scheme}.webp`);
      expect(find(root, 'source').getAttribute('srcset')).toBe(
        scheme === 'dark' ? '/media/dark.webp 800w' : '/media/light.webp 480w',
      );
      expect(root.querySelector('source[media]')).toBeNull();
      expect(image.alt).toBe(LIGHT.alt);
      expect([image.width, image.height, image.style.getPropertyValue('--bx-image-ratio')]).toEqual(
        [480, 320, '480 / 320'],
      );
      expect(image.classList.contains('scheme-image')).toBe(true);
      if (type === 'gallery') {
        expect(find(root, 'a').getAttribute('href')).toBe(`/media/${scheme}.webp`);
      }
    }

    theme.chooseScheme('system');
    await settle(fixture);
    expect(root.querySelectorAll('source[media]')).toHaveLength(type === 'gallery' ? 2 : 1);
    fixture.componentRef.setInput('block', block(type, null));
    theme.chooseScheme('dark');
    await settle(fixture);
    expect(image.getAttribute('src')).toBe('/media/light.webp');
    expect(image.classList.contains('scheme-image')).toBe(false);
    expect(root.querySelector('source[media]')).toBeNull();
  });
});
