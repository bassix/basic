import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, RouterOutlet, provideRouter } from '@angular/router';
import { type Locale } from '@basic/i18n';

import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';
import { LanguageMenu } from '../language-menu/language-menu';

import { LanguageLinks } from './language-links';
import { LanguageSwitch } from './language-switch';

@Component({ selector: 'bx-test-language-page', template: '' })
class Page {}

@Component({
  selector: 'bx-test-v4-languages',
  imports: [LanguageMenu, LanguageSwitch, RouterOutlet],
  template:
    '<bx-language-switch active="de" [order]="order" /><bx-language-menu active="de" [order]="order" /><router-outlet />',
})
class Host {
  public readonly order: readonly Locale[] = ['de', 'en'];
}

interface ResolvedPage {
  readonly data: {
    readonly contentModel?: 'v4';
    readonly tag?: {
      readonly alternates: readonly { readonly locale: Locale; readonly path: string }[];
    };
  };
  readonly seo?: {
    readonly alternates?: readonly { readonly locale: Locale; readonly path: string }[];
  };
}
const PAGES: Readonly<Record<string, ResolvedPage>> = {
  managed: {
    data: { contentModel: 'v4' },
    seo: {
      alternates: [
        { locale: 'de', path: '/de/leistungen/webdesign' },
        { locale: 'en', path: '/en/services/web-design' },
      ],
    },
  },
  next: {
    data: { contentModel: 'v4' },
    seo: { alternates: [{ locale: 'de', path: '/de/andere-seite' }] },
  },
  legacy: {
    data: {},
    seo: {
      alternates: [
        { locale: 'de', path: '/de/legacy' },
        { locale: 'en', path: '/en/legacy' },
      ],
    },
  },
  small: {
    data: {
      contentModel: 'v4',
      tag: {
        alternates: [
          { locale: 'de', path: '/de/journal/tag/small' },
          { locale: 'en', path: '/en/journal/tag/small' },
        ],
      },
    },
    seo: { alternates: [] },
  },
  empty: { data: { contentModel: 'v4' }, seo: { alternates: [] } },
  missing: { data: { contentModel: 'v4' } },
};

async function open(path = 'managed'): Promise<ComponentFixture<Host>> {
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideRouter([
        {
          path: ':lang',
          children: Object.entries(PAGES).map(([path, page]) => ({
            path,
            component: Page,
            resolve: { page: () => page },
          })),
        },
      ]),
    ],
  });
  await useLanguage('en');
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  await TestBed.inject(Router).navigateByUrl(`/de/${path}`);
  await settle(fixture);
  return fixture;
}

function languages(root: HTMLElement, selector: string): string[] {
  return [...root.querySelectorAll<HTMLAnchorElement>(`${selector} a`)].map(link => link.hreflang);
}

const CONTROLS = ['bx-language-switch', 'bx-language-menu'];

it('uses resolved v4 published DE/EN alternates in the real shared service, menu and switch', async () => {
  const fixture = await open();
  const root = fixture.nativeElement as HTMLElement;
  const service = TestBed.inject(LanguageLinks);
  const router = TestBed.inject(Router);
  expect(service.available()).toEqual(['de', 'en']);
  expect(router.serializeUrl(service.targets().de)).toBe('/de/leistungen/webdesign');
  expect(router.serializeUrl(service.targets().en)).toBe('/en/services/web-design');
  for (const selector of CONTROLS) {
    expect(languages(root, selector)).toEqual(['de', 'en']);
    expect(
      [...root.querySelectorAll(`${selector} a`)].map(link => link.getAttribute('href')),
    ).toEqual(['/de/leistungen/webdesign', '/en/services/web-design']);
    expect(root.querySelector(`${selector} a[hreflang="fr"]`)).toBeNull();
    expect(root.querySelector(`${selector} a[aria-current="true"]`)?.getAttribute('hreflang')).toBe(
      'de',
    );
  }
});

it('recomputes both controls after navigation and retains all seven v3 choices without the marker', async () => {
  const fixture = await open();
  const root = fixture.nativeElement as HTMLElement;
  const router = TestBed.inject(Router);
  await router.navigateByUrl('/de/next');
  await settle(fixture);
  expect(TestBed.inject(LanguageLinks).available()).toEqual(['de']);
  for (const selector of CONTROLS) {
    expect(languages(root, selector)).toEqual(['de']);
    expect(root.querySelector(`${selector} a`)?.getAttribute('href')).toBe('/de/andere-seite');
  }
  await router.navigateByUrl('/de/legacy');
  await settle(fixture);
  expect(TestBed.inject(LanguageLinks).available()).toBeNull();
  for (const selector of CONTROLS) {
    expect(languages(root, selector)).toEqual(['de', 'en', 'pl', 'fr', 'es', 'nl', 'it']);
    expect(root.querySelector(`${selector} a[hreflang="fr"]`)?.getAttribute('href')).toBe('/fr');
  }
});

it('fails closed in both v4 controls when resolved published alternates are empty or absent', async () => {
  const fixture = await open('empty');
  const root = fixture.nativeElement as HTMLElement;
  const router = TestBed.inject(Router);
  for (const path of ['empty', 'missing']) {
    await router.navigateByUrl(`/de/${path}`);
    await settle(fixture);
    expect(TestBed.inject(LanguageLinks).available()).toEqual([]);
    for (const selector of CONTROLS) expect(languages(root, selector)).toEqual([]);
  }
});

it('offers the archive languages in both controls when a small v4 archive has no SEO alternates', async () => {
  const fixture = await open('small');
  const root = fixture.nativeElement as HTMLElement;
  for (const selector of CONTROLS) {
    expect(languages(root, selector)).toEqual(['de', 'en']);
    expect(
      [...root.querySelectorAll(`${selector} a`)].map(link => link.getAttribute('href')),
    ).toEqual(['/de/journal/tag/small', '/en/journal/tag/small']);
  }
});
