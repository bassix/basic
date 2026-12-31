import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MediaApi, type MediaRef } from '@basic/api';
import { type Observable, of } from 'rxjs';

import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { Picture } from './picture';

const REF: MediaRef = {
  key: 'start-hero',
  alt: 'The <b>facade</b> of the house',
  variants: [
    { url: '/media/a/v1-x/960.webp', width: 960, height: 540, mime: 'image/webp' },
    { url: '/media/a/v1-x/480.webp', width: 480, height: 270, mime: 'image/webp' },
  ],
};

@Component({
  imports: [Picture],
  template: `<bx-picture [key]="key()" [priority]="priority()" [alt]="alt()" />`,
})
class Host {
  public readonly key = signal('start-hero');
  public readonly priority = signal(false);
  public readonly alt = signal<string | undefined>(undefined);
}

async function render(
  lookup: (key: string, locale: string) => Observable<MediaRef | null>,
): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement; host: Host }> {
  TestBed.configureTestingModule({
    providers: [provideCoreTexts(), { provide: MediaApi, useValue: { byKey: lookup } }],
  });
  await useLanguage('de');
  const fixture = TestBed.createComponent(Host);

  await settle(fixture);

  return { fixture, root: fixture.nativeElement as HTMLElement, host: fixture.componentInstance };
}

describe('Picture', () => {
  it('reports an image that already failed before hydration attached its error listener', async () => {
    const complete = jest
      .spyOn(HTMLImageElement.prototype, 'complete', 'get')
      .mockReturnValue(true);
    try {
      TestBed.configureTestingModule({
        providers: [provideCoreTexts(), { provide: MediaApi, useValue: { byKey: jest.fn() } }],
      });
      await useLanguage();
      const fixture = TestBed.createComponent(Picture);
      fixture.componentRef.setInput('image', REF);
      const failed = jest.fn();
      fixture.componentInstance.failed.subscribe(failed);
      await settle(fixture);
      expect(failed).toHaveBeenCalledTimes(1);
    } finally {
      complete.mockRestore();
    }
  });
  it('accepts a delivered image with contain fit, emits load failures and makes no key request', async () => {
    const lookup = jest.fn();
    TestBed.configureTestingModule({
      providers: [provideCoreTexts(), { provide: MediaApi, useValue: { byKey: lookup } }],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(Picture);
    fixture.componentRef.setInput('image', REF);
    fixture.componentRef.setInput('fit', 'contain');
    fixture.componentRef.setInput('alt', '');
    const failed = jest.fn();
    fixture.componentInstance.failed.subscribe(failed);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.classList.contains('contain')).toBe(true);
    expect(find<HTMLImageElement>(root, 'img').alt).toBe('');
    expect(find(root, 'img').getAttribute('width')).toBe('960');
    expect(lookup).not.toHaveBeenCalled();
    find(root, 'img').dispatchEvent(new Event('error'));
    expect(failed).toHaveBeenCalledTimes(1);
    fixture.componentRef.setInput('key', 'ambiguous');
    await settle(fixture);
    expect(root.querySelector('img')).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
  });
  it('renders the renditions as a WebP srcset with the size, the alt text as text and lazy loading', async () => {
    let asked = '';
    const { root } = await render((key, locale) => {
      asked = `${key}:${locale}`;

      return of(REF);
    });
    const img = find<HTMLImageElement>(root, 'img');

    expect(asked).toBe('start-hero:de');
    expect(find(root, 'source').getAttribute('type')).toBe('image/webp');
    expect(img.getAttribute('srcset')).toBe(
      '/media/a/v1-x/480.webp 480w, /media/a/v1-x/960.webp 960w',
    );
    expect(img.getAttribute('src')).toBe('/media/a/v1-x/960.webp');
    expect(img.getAttribute('width')).toBe('960');
    expect(img.getAttribute('height')).toBe('540');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('fetchpriority')).toBeNull();
    expect(img.alt).toBe('The <b>facade</b> of the house');
    expect(root.querySelector('b')).toBeNull();
  });

  it('loads the priority image eagerly and lets the alt input override the metadata', async () => {
    const { fixture, root, host } = await render(() => of(REF));

    host.priority.set(true);
    host.alt.set('Custom');
    await settle(fixture);
    const img = find<HTMLImageElement>(root, 'img');

    expect(img.getAttribute('loading')).toBeNull();
    expect(img.getAttribute('fetchpriority')).toBe('high');
    expect(img.alt).toBe('Custom');
  });

  it('renders nothing for a key without a public image', async () => {
    const { root } = await render(() => of(null));

    expect(root.querySelector('picture')).toBeNull();
    expect(root.querySelector('img')).toBeNull();
  });

  it('renders nothing for a declared key without a released image (empty variants)', async () => {
    const { root } = await render(() => of({ key: 'start-hero', variants: [], alt: '' }));

    expect(root.querySelector('picture')).toBeNull();
    expect(root.querySelector('img')).toBeNull();
  });
});
