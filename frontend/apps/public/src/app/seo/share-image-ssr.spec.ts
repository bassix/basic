import { ChangeDetectionStrategy, Component, destroyPlatform } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { bootstrapApplication, provideClientHydration } from '@angular/platform-browser';
import {
  ɵENABLE_DOM_EMULATION as ENABLE_DOM_EMULATION,
  provideServerRendering,
  renderApplication,
} from '@angular/platform-server';
import { provideRouter, RouterOutlet } from '@angular/router';
import { MediaApi, SiteApi } from '@basic/api';
import { delay, of } from 'rxjs';

import { provideCoreTexts } from '../../../../../libs/core/testing/texts';

import { providePageMeta } from './page-meta';

@Component({ template: '', changeDetection: ChangeDetectionStrategy.OnPush })
class Blank {}

@Component({
  selector: 'bx-share-ssr-fixture',
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<router-outlet />',
})
class ShareSsrFixture {}

it.each(['', 'contact', 'blog/story'])(
  'serializes the public share image before the initial %s response completes',
  async path => {
    TestBed.resetTestingModule();
    const runtime = globalThis as typeof globalThis & { ngServerMode?: boolean };
    const previousServerMode = runtime.ngServerMode;
    const originalHead = document.head.innerHTML;
    const originalBody = document.body.innerHTML;
    const rendition =
      '/media/00000000-0000-4000-8000-000000000001/v2-' +
      'b'.repeat(64) +
      '/a-public-studio-1600.webp';
    const image = {
      alt: 'A public studio',
      variants: [{ url: rendition, width: 1600, height: 900, mime: 'image/webp' }],
    };
    const byKey = jest.fn(() => of({ ...image, key: 'og-default' }).pipe(delay(1)));
    try {
      runtime.ngServerMode = true;
      document.head.innerHTML = '<base href="/">';
      document.body.innerHTML = '<bx-share-ssr-fixture></bx-share-ssr-fixture>';
      const html = await renderApplication(
        context =>
          bootstrapApplication(
            ShareSsrFixture,
            {
              providers: [
                provideCoreTexts(),
                {
                  provide: SiteApi,
                  useValue: { get: () => of({ defaultShareImage: 'og-default' }) },
                },
                { provide: MediaApi, useValue: { byKey } },
                provideRouter([
                  {
                    path: path === '' ? 'en' : 'en/' + path,
                    component: Blank,
                    data: {
                      seo: {
                        titleKey: 'blog.title',
                        title: 'Public page',
                        origin: 'https://public.invalid',
                        ...(path === 'blog/story'
                          ? {
                              image: { ...image, alt: 'The post head image' },
                              article: { publishedAt: null },
                            }
                          : {}),
                      },
                    },
                  },
                ]),
                providePageMeta(),
                provideClientHydration(),
                provideServerRendering(),
              ],
            },
            context,
          ),
        {
          document,
          url: 'http://localhost/en/' + path,
          allowedHosts: ['localhost'],
          platformProviders: [{ provide: ENABLE_DOM_EMULATION, useValue: false }],
        },
      );
      const parsed = new DOMParser().parseFromString(html, 'text/html');
      const content = (property: string): string | null =>
        parsed.querySelector(`meta[property="${property}"]`)?.getAttribute('content') ?? null;
      expect(parsed.head.querySelectorAll('meta[property="og:image"]')).toHaveLength(1);
      expect(content('og:image')).toBe('https://public.invalid' + rendition);
      expect(content('og:image:width')).toBe('1600');
      expect(content('og:image:height')).toBe('900');
      expect(content('og:image:alt')).toBe(
        path === 'blog/story' ? 'The post head image' : 'A public studio',
      );
      expect(parsed.querySelector('meta[name="twitter:card"]')?.getAttribute('content')).toBe(
        'summary_large_image',
      );
      expect(html).not.toContain('/api/admin/media');
      expect(html).not.toContain('/original');
      if (path === 'blog/story') expect(byKey).not.toHaveBeenCalled();
      else expect(byKey).toHaveBeenCalledWith('og-default', 'en');
    } finally {
      destroyPlatform();
      runtime.ngServerMode = previousServerMode;
      document.head.innerHTML = originalHead;
      document.body.innerHTML = originalBody;
    }
  },
);
