import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MediaApi } from '@basic/api';

import { polyfillDialog } from '../../testing/dialog';
import { find } from '../../testing/dom';
import { replay } from '../../testing/replay';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';
import { type BlockImage } from '../blocks/block';

import { ImageCarousel } from './image-carousel';

const IMAGES: readonly BlockImage[] = Array.from({ length: 5 }, (_, index) => ({
  alt: index === 1 ? '' : `Image <script>canary-${index}</script>`,
  variants: [160, 960, 1920].map(width => ({
    url: `/media/image-${index}/${width}.webp`,
    width,
    height: width / (index % 2 ? 1.5 : 1),
    mime: 'image/webp',
  })),
}));

beforeAll(polyfillDialog);
afterEach(() => {
  document.body.replaceChildren();
});

async function render(
  images = IMAGES,
  index = 0,
): Promise<{
  fixture: ComponentFixture<ImageCarousel>;
  root: HTMLElement;
  lookup: jest.Mock;
}> {
  const lookup = jest.fn();
  TestBed.configureTestingModule({
    providers: [provideCoreTexts(), { provide: MediaApi, useValue: { byKey: lookup } }],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(ImageCarousel);
  fixture.componentRef.setInput('images', images);
  fixture.componentRef.setInput('index', index);
  fixture.componentRef.setInput('label', 'Example images');
  document.body.append(fixture.nativeElement as HTMLElement);
  await settle(fixture);
  return { fixture, root: fixture.nativeElement as HTMLElement, lookup };
}

function key(root: HTMLElement, value: string, strip = true): void {
  find(root, strip ? '[role="tab"][aria-selected="true"]' : '.opener button').dispatchEvent(
    new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }),
  );
}

describe('ImageCarousel', () => {
  it('aligns image one using only the boundary copies already rendered during hydration', async () => {
    const alignments: { slides: number; left: number }[] = [];
    const width = jest.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains('track') ? 300 : 0;
    });
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo');
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
      configurable: true,
      value(this: HTMLElement, options: ScrollToOptions): void {
        if (!this.classList.contains('track')) return;
        const left = options.left ?? 0;
        alignments.push({ slides: this.children.length, left });
        this.scrollLeft = left;
      },
    });
    try {
      const { root, fixture } = await render();
      // Hydration can defer alignment until the frame after the boundary copies render.
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      expect(alignments).toContainEqual({ slides: 7, left: 300 });
      expect(alignments.every(({ slides, left }) => left === (slides === 7 ? 300 : 0))).toBe(true);
      expect(find(root, '.position').textContent).toBe('Image 1 of 5');
      expect(find(root, '[role="tab"]').getAttribute('aria-selected')).toBe('true');
      expect(fixture.componentInstance.index()).toBe(0);
    } finally {
      width.mockRestore();
      if (original) Object.defineProperty(HTMLElement.prototype, 'scrollTo', original);
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
    }
  });

  it('wraps on a replayed left arrow', async () => {
    const { root, fixture } = await render();
    const tab = find(root, '[role="tab"][aria-selected="true"]');
    replay(tab, new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await settle(fixture);
    expect(fixture.componentInstance.index()).toBe(4);
  });

  it('uses the start index, delivered pictures, empty alts and exactly two tab stops', async () => {
    const { root, fixture, lookup } = await render(IMAGES, 1);
    expect(fixture.componentInstance.index()).toBe(1);
    expect(find(root, '.position').textContent).toBe('Image 2 of 5');
    expect(root.querySelectorAll('[role="tab"][tabindex="0"]')).toHaveLength(1);
    expect(find<HTMLButtonElement>(root, '.previous button').tabIndex).toBe(-1);
    expect(find<HTMLButtonElement>(root, '.next button').tabIndex).toBe(-1);
    expect(find<HTMLElement>(root, '.track').tabIndex).toBe(-1);
    expect(find<HTMLButtonElement>(root, '.opener button').tabIndex).toBe(0);
    expect(find<HTMLImageElement>(root, '[role="tabpanel"]:not([aria-hidden]) img').alt).toBe('');
    expect(root.querySelector('script')).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
    expect(root.querySelector('bx-lightbox img')).toBeNull();
    expect(find(root, '.thumbnail img').getAttribute('src')).toBe('/media/image-0/160.webp');
    fixture.componentRef.setInput('index', 99);
    await settle(fixture);
    expect(fixture.componentInstance.index()).toBe(4);
  });

  it('wraps arrows and thumbnail keys, follows focus, supports Home and End without a second announcement', async () => {
    const { root, fixture } = await render();
    key(root, 'ArrowLeft');
    await settle(fixture);
    expect(fixture.componentInstance.index()).toBe(4);
    expect(find(root, '[role="tab"][aria-selected="true"]')).toBe(document.activeElement);
    expect(find(root, 'p.live').textContent).toBe('');
    key(root, 'ArrowRight');
    await settle(fixture);
    expect(fixture.componentInstance.index()).toBe(0);
    key(root, 'End');
    await settle(fixture);
    expect(fixture.componentInstance.index()).toBe(4);
    key(root, 'Home');
    await settle(fixture);
    expect(fixture.componentInstance.index()).toBe(0);
    find<HTMLButtonElement>(root, '.previous button').click();
    await settle(fixture);
    expect(fixture.componentInstance.index()).toBe(4);
    find<HTMLButtonElement>(root, '.next button').click();
    await settle(fixture);
    expect(find(root, '.position').textContent).toBe('Image 1 of 5');
    expect(find(root, 'p.live').textContent).toBe('Image 1 of 5. Image <script>canary-0</script>');
  });

  it('moves from the opener and follows the viewer’s last image, returning focus to the opener', async () => {
    const { root, fixture } = await render();
    key(root, 'ArrowRight', false);
    await settle(fixture);
    find<HTMLElement>(root, '.track').click();
    await settle(fixture);
    expect(find(root, 'bx-lightbox img').getAttribute('src')).toBe('/media/image-1/1920.webp');
    expect(find(root, 'p.live').textContent).toBe('');
    find(root, 'bx-lightbox dialog').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'End', bubbles: true }),
    );
    await settle(fixture);
    expect(fixture.componentInstance.index()).toBe(4);
    find<HTMLButtonElement>(root, 'bx-lightbox header button').click();
    await settle(fixture);
    expect(find(root, '.position').textContent).toBe('Image 5 of 5');
    expect(find(root, '.opener button')).toBe(document.activeElement);
    expect(root.querySelector('bx-lightbox img')).toBeNull();
  });

  it('keeps a single-image strip and opener, without arrows or a position chip; an empty set has no control', async () => {
    const { root, fixture } = await render(IMAGES.slice(0, 1));
    expect(root.querySelector('.arrow')).toBeNull();
    expect(root.querySelector('.position')).toBeNull();
    expect(root.querySelectorAll('[role="tab"]')).toHaveLength(1);
    key(root, 'ArrowRight');
    await settle(fixture);
    expect(fixture.componentInstance.index()).toBe(0);
    fixture.componentRef.setInput('images', []);
    await settle(fixture);
    expect(find(root, '.stage').textContent?.trim()).toBe('No image available.');
    expect(root.querySelector('.opener')).toBeNull();
    expect(root.querySelector('[role="tablist"]')).toBeNull();
  });

  it('shows a failed slide in the same stage and keeps other images usable', async () => {
    const { root, fixture } = await render();
    const stage = find(root, '.stage');
    find(root, '[role="tabpanel"]:not([aria-hidden]) img').dispatchEvent(new Event('error'));
    await settle(fixture);
    expect(find(root, '[role="tabpanel"]:not([aria-hidden]) .message').textContent).toBe(
      'This image could not load.',
    );
    expect(find(root, '.stage')).toBe(stage);
    expect(find(root, '.thumbnail').querySelector('img')).toBeNull();
    expect(find(root, '.thumbnail bx-icon').getAttribute('name')).toBe('photo_library');
    expect(find(root, '.thumbnail').getAttribute('aria-label')).toBe(
      'Image 1 of 5: Image <script>canary-0</script>',
    );
    key(root, 'ArrowRight');
    await settle(fixture);
    expect(find(root, '[role="tabpanel"]:not([aria-hidden]) img').getAttribute('src')).toBe(
      '/media/image-1/1920.webp',
    );
  });

  it('uses the real thumbnail error path for a failure before its slide is loaded', async () => {
    const { root, fixture } = await render();
    const second = root.querySelectorAll('.thumbnail')[1];
    if (!second) throw new Error('Missing second thumbnail');
    find(second as HTMLElement, 'img').dispatchEvent(new Event('error'));
    await settle(fixture);
    expect(second.querySelector('img')).toBeNull();
    expect(find(second as HTMLElement, 'bx-icon').getAttribute('name')).toBe('photo_library');
    expect(second.getAttribute('aria-label')).toBe('Image 2 of 5');
    key(root, 'ArrowRight');
    await settle(fixture);
    expect(find(root, '[role="tabpanel"]:not([aria-hidden]) .message').textContent).toBe(
      'This image could not load.',
    );
  });

  it('reads boundary copies from native scrolling and corrects them only after scrolling settles', async () => {
    const { root, fixture } = await render();
    const track = find<HTMLElement>(root, '.track');
    Object.defineProperty(track, 'clientWidth', { value: 300 });
    const scroll = jest.fn((options: ScrollToOptions) => {
      track.scrollLeft = options.left ?? 0;
    });
    Object.defineProperty(track, 'scrollTo', { value: scroll });
    track.scrollLeft = 0;
    track.dispatchEvent(new Event('scroll'));
    await settle(fixture);
    expect(fixture.componentInstance.index()).toBe(4);
    expect(track.scrollLeft).toBe(0);
    track.dispatchEvent(new Event('scrollend'));
    expect(scroll).toHaveBeenLastCalledWith({ left: 1500, behavior: 'instant' });
    track.scrollLeft = 1800;
    track.dispatchEvent(new Event('scroll'));
    await settle(fixture);
    expect(fixture.componentInstance.index()).toBe(0);
    track.dispatchEvent(new Event('scrollend'));
    expect(scroll).toHaveBeenLastCalledWith({ left: 300, behavior: 'instant' });
    expect(find(root, '.position').textContent).toBe('Image 1 of 5');
  });

  it('scrolls only the thumbnail strip and reserves room for the selected thumbnail’s focus ring', async () => {
    const { root, fixture } = await render();
    const strip = find<HTMLElement>(root, '.strip');
    Object.defineProperty(strip, 'clientWidth', { value: 200 });
    root.querySelectorAll('[role="tab"]').forEach((tab, index) => {
      Object.defineProperty(tab, 'offsetLeft', { value: 4 + index * 76 });
      Object.defineProperty(tab, 'offsetWidth', { value: 64 });
    });
    const scroll = jest.fn((options: ScrollToOptions) => {
      strip.scrollLeft = options.left ?? 0;
    });
    Object.defineProperty(strip, 'scrollTo', { value: scroll });
    key(root, 'End');
    await settle(fixture);
    expect(scroll).toHaveBeenLastCalledWith({ left: 176, behavior: 'instant' });
    key(root, 'Home');
    await settle(fixture);
    expect(scroll).toHaveBeenLastCalledWith({ left: 0, behavior: 'instant' });
  });
});
