import { provideHttpClient, withFetch } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';

import { polyfillDialog } from '../../testing/dialog';
import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { RichText } from './rich-text';

const SIZES = '(min-width: 48rem) 22.5rem, 100vw';

function figure(name: string, alt: string, lightbox: boolean): string {
  const picture = `<picture><img src="/media/${name}/960.webp" srcset="/media/${name}/480.webp 480w, /media/${name}/960.webp 960w" sizes="${SIZES}" width="960" height="640" alt="${alt}" loading="lazy" decoding="async"></picture>`;

  return lightbox
    ? `<figure class="bx-post-image bx-post-image-full bx-post-image-lightbox"><a href="/media/${name}/960.webp" rel="noopener noreferrer">${picture}</a></figure>`
    : `<figure class="bx-post-image bx-post-image-full">${picture}</figure>`;
}

const gallery = (lightbox: boolean): string =>
  `<div class="bx-post-gallery${lightbox ? ' bx-post-gallery-lightbox' : ''}">${['a', 'b', 'c']
    .map(name => figure(name, `Image ${name}`, lightbox))
    .join('')}</div>`;

@Component({
  imports: [RichText],
  template:
    '<button id="before" type="button">Before</button><bx-rich-text [html]="html" [responsiveMedia]="true" />',
})
class Host {
  public html = '';
}

async function render(
  html: string,
): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement }> {
  TestBed.configureTestingModule({
    providers: [provideCoreTexts(), provideHttpClient(withFetch()), provideHttpClientTesting()],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);

  fixture.componentInstance.html = html;
  await settle(fixture);
  document.body.append(fixture.nativeElement as HTMLElement);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

const links = (root: HTMLElement): HTMLAnchorElement[] =>
  Array.from(root.querySelectorAll<HTMLAnchorElement>('figure.bx-post-image-lightbox > a'));

beforeAll(polyfillDialog);

afterEach(() => {
  document.body.replaceChildren();
  document.body.style.overflow = '';
});

describe('RichText gallery lightbox (issue 1254)', () => {
  it('leaves the markup and the behaviour of a gallery without the option as they were', async () => {
    const { fixture, root } = await render(gallery(false));

    expect(links(root)).toHaveLength(0);
    expect(root.querySelectorAll('.bx-post-gallery figure')).toHaveLength(3);
    find(root, 'figure img').click();
    await settle(fixture);
    expect(root.querySelector('bx-lightbox')).toBeNull();
    expect(root.querySelector('dialog')).toBeNull();
  });

  it('opens the largest rendition in the overlay on click and gives focus back when it closes', async () => {
    const { fixture, root } = await render(gallery(true));
    const thumbnails = links(root);

    expect(thumbnails.map(link => link.getAttribute('href'))).toEqual([
      '/media/a/960.webp',
      '/media/b/960.webp',
      '/media/c/960.webp',
    ]);

    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    thumbnails[1]?.querySelector('img')?.dispatchEvent(click);
    await settle(fixture);

    const dialog = find<HTMLDialogElement>(root, 'dialog');
    expect(click.defaultPrevented).toBe(true);
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector('h2')?.textContent.trim()).toBe('Image 2 of 3');
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe('/media/b/960.webp');
    expect(dialog.querySelector('figcaption')?.textContent).toBe('Image b');
    expect(dialog.querySelector('img')?.getAttribute('alt')).toBe('');
    const live = dialog
      .querySelector('p.live[aria-live="polite"]')
      ?.textContent.replace(/\s+/g, ' ')
      .trim();
    expect(live).toBe('');
    expect(dialog.getAttribute('aria-label')).toBe('Image 2 of 3');
    expect(document.body.style.overflow).toBe('hidden');

    find<HTMLElement>(dialog, 'header bx-icon-button').click();
    await settle(fixture);
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(thumbnails[1]);
    expect(document.body.style.overflow).toBe('');
  });

  it('steps with the buttons and the arrow keys and wraps around at both ends', async () => {
    const { fixture, root } = await render(gallery(true));

    find(root, 'figure.bx-post-image-lightbox > a img').dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }),
    );
    await settle(fixture);

    const dialog = find<HTMLDialogElement>(root, 'dialog');
    const shown = (): string => dialog.querySelector('img')?.getAttribute('src') ?? '';
    const press = async (key: string): Promise<void> => {
      find(dialog, 'header bx-icon-button').dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true }),
      );
      await settle(fixture);
    };

    expect(shown()).toBe('/media/a/960.webp');
    await press('ArrowLeft');
    expect(shown()).toBe('/media/c/960.webp');
    await press('ArrowRight');
    expect(shown()).toBe('/media/a/960.webp');
    find<HTMLElement>(dialog, '.stage > bx-icon-button:last-child').click();
    await settle(fixture);
    expect(shown()).toBe('/media/b/960.webp');
    expect(dialog.querySelector('h2')?.textContent.trim()).toBe('Image 2 of 3');
    expect(dialog.querySelector('p.live')?.textContent).toBe('Image 2 of 3. Image b');
  });
});
