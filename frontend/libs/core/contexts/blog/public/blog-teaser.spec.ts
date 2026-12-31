import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PageHead } from '@basic/components';

import { BlogTeaser } from './blog-teaser';

describe('public blog teaser', () => {
  it('renders generated variants with localized alt and intrinsic dimensions', () => {
    const fixture = TestBed.createComponent(BlogTeaser);
    fixture.componentRef.setInput('media', {
      alt: 'Ein ruhiger See',
      variants: [
        { url: '/media/one.webp', mime: 'image/webp', width: 800, height: 600 },
        { url: '/media/one.jpg', mime: 'image/jpeg', width: 800, height: 600 },
      ],
    });
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const image = host.querySelector('img');
    expect(image?.getAttribute('src')).toBe('/media/one.jpg');
    expect(image?.getAttribute('alt')).toBe('Ein ruhiger See');
    expect(image?.getAttribute('width')).toBe('800');
    expect(image?.getAttribute('height')).toBe('600');
    expect(host.style.getPropertyValue('--bx-image-ratio')).toBe('800 / 600');
    expect(host.querySelector('source')?.getAttribute('srcset')).toBe('/media/one.webp 800w');
    expect(host.querySelector('source')?.getAttribute('sizes')).toBe(
      'auto, (min-width: 768px) 33vw, 100vw',
    );
    fixture.componentRef.setInput('eager', true);
    fixture.componentRef.setInput('sizes', '100vw');
    fixture.detectChanges();
    expect(host.querySelector('source')?.getAttribute('sizes')).toBe('100vw');
  });
  it('falls back cleanly when the public reference is null', () => {
    const fixture = TestBed.createComponent(BlogTeaser);
    fixture.componentRef.setInput('media', null);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelector('.image-placeholder')?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('public blog teaser picture shape', () => {
  it('keeps 16/9 and cover on its own and reads the cap of a page head only through its properties', () => {
    const scss = readFileSync(join(__dirname, 'blog-teaser.scss'), 'utf8');

    expect(scss).toContain('--teaser-ratio: var(--bx-head-media-ratio, 16 / 9)');
    expect(scss).toContain('--teaser-ratio: var(--bx-head-media-ratio, 6 / 5)');
    expect(scss).toContain('aspect-(--teaser-ratio)');
    expect(scss).toContain('object-cover');
    expect(scss).toContain('max-h-(--bx-head-media-max-height)');
  });

  it('forwards the deprecated stackedHeight input to the page head around it', () => {
    @Component({
      imports: [BlogTeaser, PageHead],
      template:
        '<bx-page-head heading="T"><bx-blog-teaser hero stackedHeight="compact" /></bx-page-head>',
    })
    class InHead {}

    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(InHead);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('bx-page-head')?.getAttribute('data-media-stacked')).toBe('compact');
  });

  it("sets no legacy styling attribute inside a head, so the ratio is the head's and not the teaser's own cap", () => {
    @Component({
      imports: [BlogTeaser, PageHead],
      template:
        '<bx-page-head heading="T"><bx-blog-teaser hero stackedHeight="compact" besideBreakpoint="lg" /></bx-page-head>',
    })
    class InHeadLegacy {}

    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(InHeadLegacy);
    fixture.detectChanges();
    const teaser = (fixture.nativeElement as HTMLElement).querySelector('bx-blog-teaser');

    expect(teaser?.hasAttribute('data-stacked-height')).toBe(false);
    expect(teaser?.hasAttribute('data-beside-breakpoint')).toBe(false);
  });

  it('keeps capping as before outside a page head', () => {
    @Component({
      imports: [BlogTeaser],
      template: '<bx-blog-teaser stackedHeight="compact" besideBreakpoint="lg" />',
    })
    class Alone {}

    const fixture = TestBed.createComponent(Alone);
    fixture.detectChanges();
    const teaser = (fixture.nativeElement as HTMLElement).querySelector('bx-blog-teaser');
    const scss = readFileSync(join(__dirname, 'blog-teaser.scss'), 'utf8');

    expect(teaser?.getAttribute('data-stacked-height')).toBe('compact');
    expect(teaser?.getAttribute('data-beside-breakpoint')).toBe('lg');
    expect(scss).toContain('max-lg:max-h-page-head-stacked');
  });
});
