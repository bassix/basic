import { PLATFORM_ID, REQUEST } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';
import { ThemeService } from '../theme-toggle/theme-service';

import { RichText } from './rich-text';
import { cleanRichText } from './sanitize';

const PICTURE =
  '<figure class="bx-post-image bx-post-image-full bx-post-image-lightbox">' +
  '<a href="/media/light.webp"><picture>' +
  '<source media="(prefers-color-scheme: dark)" type="image/webp" srcset="/media/dark.webp 800w">' +
  '<source type="image/webp" srcset="/media/light.webp 640w">' +
  '<img src="/media/light.webp" width="640" height="320" alt="Shared alt" loading="lazy">' +
  '</picture></a><figcaption>Same caption</figcaption></figure>';

describe('rich-text figure schemes', () => {
  it('follows manual and system choices in place, keeping one image and the light dimensions', async () => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
    await useLanguage();
    const theme = TestBed.inject(ThemeService);
    theme.chooseScheme('system');
    const fixture = TestBed.createComponent(RichText);
    fixture.componentRef.setInput('html', PICTURE);
    fixture.componentRef.setInput('responsiveMedia', true);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const image = find<HTMLImageElement>(root, 'img');
    const source = find(root, 'source[media]');
    expect(source.getAttribute('media')).toBe('(prefers-color-scheme: dark)');
    for (const scheme of ['dark', 'light', 'dark'] as const) {
      theme.chooseScheme(scheme);
      await settle(fixture);
      expect(root.querySelectorAll('img')).toHaveLength(1);
      expect(find(root, 'img')).toBe(image);
      expect(source.getAttribute('media')).toBe(scheme === 'dark' ? 'all' : 'not all');
      expect(find(root, 'a').getAttribute('href')).toBe(`/media/${scheme}.webp`);
      expect(image.alt).toBe('Shared alt');
      expect([image.width, image.height]).toEqual([640, 320]);
      expect(image.style.getPropertyValue('--bx-image-ratio')).toBe('640 / 320');
      expect(find(root, 'figcaption').textContent).toBe('Same caption');
    }
    theme.chooseScheme('system');
    await settle(fixture);
    expect(source.getAttribute('media')).toBe('(prefers-color-scheme: dark)');
    fixture.componentRef.setInput(
      'html',
      '<picture><img src="/media/single.webp" width="640" height="320"></picture>',
    );
    await settle(fixture);
    expect(root.querySelector('source')).toBeNull();
    expect(find(root, 'img').getAttribute('style')).toBeNull();
    theme.chooseScheme('system');
    fixture.destroy();
  });

  it('selects a remembered manual choice on the server before HTML is written', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        { provide: PLATFORM_ID, useValue: 'server' },
        {
          provide: REQUEST,
          useValue: { headers: new Map([['cookie', 'bx_scheme=dark']]) },
        },
      ],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(RichText);
    fixture.componentRef.setInput('html', PICTURE);
    fixture.componentRef.setInput('responsiveMedia', true);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(find(root, 'source[media]').getAttribute('media')).toBe('all');
    expect(find(root, 'img').getAttribute('src')).toBe('/media/light.webp');
    expect(find(root, 'a').getAttribute('href')).toBe('/media/dark.webp');
    fixture.destroy();
  });

  it('removes forged internal markers, active content, arbitrary media queries and ratio styles', () => {
    const source =
      '<picture><source media="all" data-bx-scheme="dark" srcset="javascript:evil() 1w">' +
      '<img src="/media/safe.webp" style="--bx-image-ratio:0" onerror="evil()"></picture>';
    const html = cleanRichText(source, document, true);
    expect(html).not.toContain('media=');
    expect(html).not.toContain('data-bx-scheme');
    expect(html).not.toContain('style=');
    expect(html).not.toContain('evil()');
    expect(cleanRichText(PICTURE, document)).not.toContain('<source');
  });
});
