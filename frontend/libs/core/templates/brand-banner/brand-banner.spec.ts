import { Component, input } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ThemeService } from '@basic/components';

import { find } from '../../testing/dom';
import { SITE_NAME } from '../public-shell/site-name';

import { BrandBanner } from './brand-banner';

@Component({
  imports: [BrandBanner],
  template: '<bx-brand-banner [priority]="priority()" />',
})
class Host {
  public readonly priority = input(false);
}

const DIR = '/assets/brand/banner';

async function render(
  choice?: 'light' | 'dark',
  priority = false,
): Promise<{ root: HTMLElement; update: () => Promise<void> }> {
  if (choice !== undefined) {
    document.cookie = `bx_scheme=${choice}; Path=/`;
  }

  const fixture: ComponentFixture<Host> = TestBed.createComponent(Host);

  fixture.componentRef.setInput('priority', priority);

  const update = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  await update();

  return { root: fixture.nativeElement as HTMLElement, update };
}

const sourcesOf = (root: HTMLElement): (string | null)[][] =>
  Array.from(root.querySelectorAll('picture source')).map(source => [
    source.getAttribute('media'),
    source.getAttribute('type'),
    source.getAttribute('srcset'),
  ]);

beforeEach(() => {
  TestBed.configureTestingModule({ providers: [{ provide: SITE_NAME, useValue: 'Acme Studio' }] });
});

afterEach(() => {
  document.cookie = 'bx_scheme=; Path=/; Max-Age=0';
  document.documentElement.removeAttribute('data-scheme');
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('style');
});

describe('BrandBanner', () => {
  it('follows prefers-color-scheme without a stored choice: dark sources first, light as the fallback', async () => {
    const { root } = await render();

    expect(sourcesOf(root)).toEqual([
      ['(prefers-color-scheme: dark)', 'image/webp', `${DIR}/basic-banner-dark-mode.webp`],
      ['(prefers-color-scheme: dark)', 'image/jpeg', `${DIR}/basic-banner-dark-mode.jpg`],
      [null, 'image/webp', `${DIR}/basic-banner-light-mode.webp`],
    ]);
    expect(find<HTMLImageElement>(root, 'picture img').getAttribute('src')).toBe(
      `${DIR}/basic-banner-light-mode.jpg`,
    );
  });

  it.each(['light', 'dark'] as const)(
    'serves the %s banner directly when the choice is stored, without media sources',
    async choice => {
      const { root } = await render(choice);

      expect(sourcesOf(root)).toEqual([
        [null, 'image/webp', `${DIR}/basic-banner-${choice}-mode.webp`],
      ]);
      expect(find<HTMLImageElement>(root, 'picture img').getAttribute('src')).toBe(
        `${DIR}/basic-banner-${choice}-mode.jpg`,
      );
    },
  );

  it('keeps the full 3:1 artwork: width 2400, height 800, named after the site by default', async () => {
    const { root } = await render();
    const img = find<HTMLImageElement>(root, 'picture img');

    expect([img.getAttribute('width'), img.getAttribute('height'), img.alt]).toEqual([
      '2400',
      '800',
      'Acme Studio',
    ]);
  });

  it('loads lazily by default and never sets a fetch priority', async () => {
    const { root } = await render();
    const img = find(root, 'picture img');

    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.hasAttribute('fetchpriority')).toBe(false);
  });

  it('is the LCP image with priority: fetchpriority high and no lazy loading', async () => {
    const { root } = await render(undefined, true);
    const img = find(root, 'picture img');

    expect(img.getAttribute('fetchpriority')).toBe('high');
    expect(img.hasAttribute('loading')).toBe(false);
  });

  it('switches the banner when the theme is toggled, and keeps the choice afterwards', async () => {
    const { root, update } = await render('light');
    const src = (): string | null => find(root, 'picture img').getAttribute('src');

    TestBed.inject(ThemeService).toggle();
    await update();

    expect(src()).toBe(`${DIR}/basic-banner-dark-mode.jpg`);
    expect(find(root, 'picture source').getAttribute('srcset')).toBe(
      `${DIR}/basic-banner-dark-mode.webp`,
    );
    expect(root.querySelectorAll('picture source')).toHaveLength(1);

    TestBed.inject(ThemeService).toggle();
    await update();

    expect(src()).toBe(`${DIR}/basic-banner-light-mode.jpg`);
  });

  it('changes from the media picture to the chosen banner on the first toggle without a stored choice', async () => {
    const { root, update } = await render();

    expect(root.querySelectorAll('picture source')).toHaveLength(3);
    TestBed.inject(ThemeService).toggle();
    await update();

    expect(root.querySelectorAll('picture source')).toHaveLength(1);
    expect(find(root, 'picture img').getAttribute('src')).toBe(`${DIR}/basic-banner-dark-mode.jpg`);
  });

  it('follows data-scheme and returns to the media sources with the choice "system"', async () => {
    const { root, update } = await render('dark');
    const src = (): string | null => find(root, 'picture img').getAttribute('src');

    expect(document.documentElement.getAttribute('data-scheme')).toBe('dark');
    expect(src()).toBe(`${DIR}/basic-banner-dark-mode.jpg`);

    TestBed.inject(ThemeService).chooseScheme('light');
    await update();

    expect(document.documentElement.getAttribute('data-scheme')).toBe('light');
    expect(src()).toBe(`${DIR}/basic-banner-light-mode.jpg`);

    TestBed.inject(ThemeService).chooseScheme('system');
    await update();

    expect(root.querySelectorAll('picture source')).toHaveLength(3);
  });

  it('offers the width of the artwork and sizes of 100vw to a full-bleed band, and nothing in the box', () => {
    TestBed.configureTestingModule({});
    const bleed = TestBed.createComponent(BrandBanner);

    bleed.componentRef.setInput('bleed', true);
    bleed.detectChanges();

    const band = bleed.nativeElement as HTMLElement;

    expect(band.classList.contains('bleed')).toBe(true);
    expect(find(band, 'img').getAttribute('sizes')).toBe('100vw');
    expect(find(band, 'img').getAttribute('srcset')).toMatch(/\.jpg 2400w$/);
    expect(
      Array.from(band.querySelectorAll('source')).every(s =>
        (s.getAttribute('srcset') ?? '').endsWith('2400w'),
      ),
    ).toBe(true);

    const box = TestBed.createComponent(BrandBanner);

    box.detectChanges();
    expect(find(box.nativeElement as HTMLElement, 'img').hasAttribute('sizes')).toBe(false);
  });
});
