import { Component, type Type, input, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';

import { polyfillDialog } from '../../testing/dialog';
import { find } from '../../testing/dom';
import { replay } from '../../testing/replay';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { type BlockComponent, type PublicBlock, blockHref, blockPage } from './block';
import { BlockRegistry, provideBlockComponents } from './block-registry';
import { Blocks } from './blocks';

@Component({
  selector: 'bx-test-hero',
  template: `<h2>{{ block().fields['heading'] }}</h2>
    @if (href(); as href) {
      <a [href]="href">go</a>
    }`,
})
class HeroBlock implements BlockComponent {
  public readonly block = input.required<PublicBlock>();
  protected readonly href = () => blockHref(this.block().fields['more']);
}

@Component({
  imports: [Blocks],
  template: `<bx-blocks [blocks]="blocks()" [framed]="framed()" />`,
})
class Host {
  public readonly blocks = signal<readonly PublicBlock[]>([]);
  public readonly framed = signal(false);
}

async function render(
  blocks: readonly PublicBlock[],
  project: Parameters<typeof provideBlockComponents>[0] = {},
  frames: Parameters<typeof provideBlockComponents>[1] = {},
  framed = false,
): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [provideCoreTexts(), provideBlockComponents(project, frames)],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);

  fixture.componentInstance.blocks.set(blocks);
  fixture.componentInstance.framed.set(framed);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();

  return fixture.nativeElement as HTMLElement;
}

const block = (type: string, fields: Record<string, unknown>, variant?: string): PublicBlock => ({
  id: `${type}-1`,
  type,
  fields,
  ...(variant === undefined ? {} : { variant }),
});

describe('bx-blocks', () => {
  it('waits for lazy types, sharing one load across blocks and renderers, then keeps their order and frame', async () => {
    let finish: (component: Type<BlockComponent>) => void = () => undefined;
    const pending = new Promise<Type<BlockComponent>>(resolve => {
      finish = resolve;
    });
    const load = jest.fn(() => pending);
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        provideBlockComponents(
          { 'x-lazy': { loadComponent: load } },
          {
            'x-lazy': { span: 'band', tone: 'alternate' },
          },
        ),
      ],
    });
    await useLanguage();
    const fixtures: ComponentFixture<Host>[] = [];

    // Creating another fixture can flush existing views: set each input before its first pass.
    for (let index = 0; index < 2; index++) {
      const fixture = TestBed.createComponent(Host);
      fixtures.push(fixture);
      fixture.componentInstance.framed.set(true);
      fixture.componentInstance.blocks.set([
        block('x-lazy', { heading: 'First' }),
        block('text', { body: { html: '<p>Middle</p>' } }),
        { ...block('x-lazy', { heading: 'Last' }), id: 'last' },
      ]);
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).querySelector('section')).toBeNull();
    }
    await Promise.resolve();
    for (const fixture of fixtures) {
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).querySelector('section')).toBeNull();
    }
    expect(load).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(BlockRegistry).component('x-lazy')).toBeNull();
    finish(HeroBlock);

    for (const fixture of fixtures) {
      await fixture.whenStable();
      fixture.detectChanges();
      const sections = [...(fixture.nativeElement as HTMLElement).querySelectorAll('section')];

      expect(sections.map(section => section.textContent?.trim())).toEqual([
        'First',
        'Middle',
        'Last',
      ]);
      expect(sections.map(section => section.dataset['tone'] ?? null)).toEqual([
        'muted',
        null,
        'plain',
      ]);
    }
    const later = TestBed.createComponent(Host);
    later.componentInstance.blocks.set([block('x-lazy', { heading: 'Later' })]);
    later.detectChanges();
    await later.whenStable();
    expect(find(later.nativeElement as HTMLElement, 'h2').textContent).toBe('Later');
    expect(load).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(BlockRegistry).component('x-lazy')).toBe(HeroBlock);
  });

  it.each([false, true])(
    'keeps existing blocks and replaces a loading placeholder, framed=%s',
    async framed => {
      let finish: (component: Type<BlockComponent>) => void = () => undefined;
      const load = jest.fn(
        () =>
          new Promise<Type<BlockComponent>>(resolve => {
            finish = resolve;
          }),
      );
      TestBed.configureTestingModule({
        providers: [
          provideCoreTexts(),
          provideBlockComponents(
            { 'x-lazy': { loadComponent: load }, 'x-eager': HeroBlock },
            {
              'x-lazy': { span: 'band', tone: 'alternate' },
              'x-eager': { span: 'band', tone: 'alternate' },
            },
          ),
        ],
      });
      await useLanguage();
      const fixture = TestBed.createComponent(Host);
      const root = fixture.nativeElement as HTMLElement;
      const eager = block('x-eager', { heading: 'Existing' });
      fixture.componentInstance.framed.set(framed);
      fixture.componentInstance.blocks.set([eager]);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const existing = find(root, 'bx-test-hero');

      fixture.componentInstance.blocks.set([eager, block('x-lazy', { heading: 'Loaded' })]);
      fixture.detectChanges();
      await Promise.resolve();
      expect(find(root, 'bx-test-hero')).toBe(existing);
      expect(root.querySelectorAll(':scope bx-blocks > section')).toHaveLength(2);
      expect(root.querySelector('[data-block="x-lazy"] bx-skeleton')).not.toBeNull();
      expect(root.querySelector('bx-error-state')).toBeNull();
      expect(load).toHaveBeenCalledTimes(1);
      if (framed) {
        expect(find(root, '[data-block="x-lazy"]').dataset['tone']).toBe('plain');
      }
      finish(HeroBlock);
      await fixture.whenStable();
      fixture.detectChanges();

      expect(find(root, '[data-block="x-eager"] bx-test-hero')).toBe(existing);
      expect(find(root, '[data-block="x-lazy"] h2').textContent).toBe('Loaded');
      expect(root.querySelector('bx-skeleton')).toBeNull();
      expect([...root.querySelectorAll('h2')].map(heading => heading.textContent)).toEqual([
        'Existing',
        'Loaded',
      ]);
    },
  );

  it('shows failed blocks, requests each type once per renderer and only retries in a new renderer', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    // A synchronous throw is handled just like a rejected import promise.
    const load = jest
      .fn<Promise<Type<BlockComponent>>, []>()
      .mockImplementationOnce(() => {
        throw new Error('unavailable');
      })
      .mockRejectedValueOnce(new Error('still unavailable'))
      .mockResolvedValue(HeroBlock);
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        provideBlockComponents({ 'x-retry': load, 'x-test-hero': HeroBlock }),
      ],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(Host);
    const root = fixture.nativeElement as HTMLElement;
    const eager = block('x-test-hero', { heading: 'Eager' });
    fixture.componentInstance.blocks.set([eager]);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    for (const heading of ['First', 'Changed', 'Changed again']) {
      fixture.componentInstance.blocks.set([eager, block('x-retry', { heading })]);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(find(root, 'h2').textContent).toBe('Eager');
      expect(
        find(root, '[data-block="x-retry"] bx-error-state [role="alert"]').textContent,
      ).toContain('Error');
      expect(root.querySelector('bx-skeleton')).toBeNull();
      expect(root.textContent).not.toContain(heading);
      expect(load).toHaveBeenCalledTimes(1);
    }
    fixture.componentInstance.blocks.set([eager]);
    fixture.detectChanges();
    fixture.componentInstance.blocks.set([eager, block('x-retry', { heading: 'Re-added' })]);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(load).toHaveBeenCalledTimes(1);

    const failedRetry = TestBed.createComponent(Host);
    failedRetry.componentInstance.blocks.set([eager, block('x-retry', { heading: 'Retry' })]);
    failedRetry.detectChanges();
    await failedRetry.whenStable();
    expect(load).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
    const retry = TestBed.createComponent(Host);
    retry.componentInstance.blocks.set([block('x-retry', { heading: 'Recovered' })]);
    retry.detectChanges();
    await retry.whenStable();
    retry.detectChanges();
    expect(find(retry.nativeElement as HTMLElement, 'h2').textContent).toBe('Recovered');
    expect(load).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });

  it('renders the core text and image blocks in order', async () => {
    const root = await render([
      block('text', { body: { html: '<p>Hello</p>' } }),
      block(
        'image',
        {
          media: {
            alt: 'Media alt',
            variants: [{ url: '/media/a/480.jpg', width: 480, height: 320, mime: 'image/jpeg' }],
          },
          caption: 'A caption',
        },
        'measure',
      ),
    ]);

    expect([...root.querySelectorAll('section')].map(s => s.dataset['block'])).toEqual([
      'text',
      'image',
    ]);
    expect(find(root, 'bx-text-block').textContent).toContain('Hello');
    const img = find<HTMLImageElement>(root, 'img');

    expect(img.getAttribute('alt')).toBe('Media alt');
    expect(img.getAttribute('width')).toBe('480');
    expect(find(root, 'figcaption').textContent).toBe('A caption');
    expect(find(root, 'figure').classList).toContain('measure');
  });

  it('renders nothing for an image without renditions', async () => {
    const root = await render([block('image', { media: null })]);

    expect(root.querySelector('img')).toBeNull();
  });

  it('renders a registered build-out type and refuses to render an unknown one', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const root = await render(
      [
        block('x-test-hero', { heading: 'Hero' }),
        block('x-missing', { heading: 'No' }),
        { ...block('x-missing', { heading: 'No' }), id: 'missing-again' },
      ],
      { 'x-test-hero': HeroBlock },
    );

    expect(find(root, 'h2').textContent).toBe('Hero');
    expect(root.textContent).not.toContain('No');
    expect(root.querySelectorAll('section')).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('takes a build-out link only as /path or https', async () => {
    const hostile = await render(
      [block('x-test-hero', { heading: 'H', more: 'javascript:alert(1)' })],
      {
        'x-test-hero': HeroBlock,
      },
    );

    expect(hostile.querySelector('a')).toBeNull();
    for (const bad of [
      '//evil.example',
      '/\\evil',
      'http://x.example',
      'data:text/html,x',
      'mailto:a@b.c',
    ]) {
      expect(blockHref(bad)).toBeNull();
    }
    expect(blockHref('/de/kontakt')).toBe('/de/kontakt');
    expect(blockHref('https://example.org/a')).toBe('https://example.org/a');
  });

  it('refuses a build-out name that is not x-prefixed, so a core type cannot be replaced', () => {
    expect(() => provideBlockComponents({ text: HeroBlock })).toThrow(/x-<name>/);
    expect(() => provideBlockComponents({}, { 'x-missing': { span: 'wide' } })).toThrow(
      /same call/,
    );
  });

  describe('page frame', () => {
    const frames = {
      'x-test-hero': { span: 'band', tone: 'alternate' },
      'x-test-wide': { span: 'wide' },
    } as const;
    const project = { 'x-test-hero': HeroBlock, 'x-test-wide': HeroBlock };
    const items = [
      block('x-test-hero', { heading: 'One' }),
      block('text', { body: { html: '<p>Text</p>' } }),
      block('x-test-hero', { heading: 'Two' }),
      block('x-test-wide', { heading: 'Three' }),
      block('x-test-hero', { heading: 'Four' }),
    ];

    it('keeps the plain stack without a frame: no wrapper, no span, no tone', async () => {
      const root = await render(items, project, frames);

      expect(find(root, 'bx-blocks').hasAttribute('data-framed')).toBe(false);
      expect(root.querySelector('.inner, [data-span], [data-tone]')).toBeNull();
    });

    it('gives a wide block the wide column; the frame of its type wins over its width', async () => {
      const wide = { width: 'wide' };
      const root = await render(
        [
          block('text', { body: { html: '<h2>Heading</h2>' }, ...wide }),
          block('text', { body: { html: '<p>Text</p>' }, width: 'normal' }),
          block('x-test-hero', { heading: 'One', ...wide }),
        ],
        project,
        frames,
        true,
      );

      expect([...root.querySelectorAll('section')].map(s => s.dataset['span'])).toEqual([
        'wide',
        'column',
        'band',
      ]);
    });

    it('lets declared types span the frame: bands alternate muted and plain, a core block stays in the column', async () => {
      const root = await render(items, project, frames, true);
      const spans = [...root.querySelectorAll('section')].map(s => [
        s.dataset['span'],
        s.dataset['tone'] ?? '',
      ]);

      expect(spans).toEqual([
        ['band', 'muted'],
        ['column', ''],
        ['band', 'plain'],
        ['wide', ''],
        ['band', 'muted'],
      ]);
      expect(root.querySelector('section[data-span=band] > .inner bx-test-hero')).not.toBeNull();
    });
  });

  it('reads a page field as an address and a name and refuses an unsafe address', () => {
    const page = (value: unknown): PublicBlock => block('x', { target: value });

    expect(blockPage(page({ href: '/en/contact', title: 'Contact' }), 'target')).toEqual({
      href: '/en/contact',
      title: 'Contact',
    });
    expect(blockPage(page({ href: 'javascript:alert(1)', title: 'Bad' }), 'target')).toBeNull();
    expect(blockPage(page(null), 'target')).toBeNull();
  });

  describe('the other core types', () => {
    const media = {
      alt: 'Library alt',
      variants: [{ url: '/media/a/480.jpg', width: 480, height: 320, mime: 'image/jpeg' }],
    };

    it('renders a gallery from the library, text beside an image and a quote with its author', async () => {
      const root = await render([
        block(
          'gallery',
          {
            images: [
              { media, alt: 'First view', caption: 'Front' },
              { media: null, alt: 'Withdrawn' },
              { media, alt: 'Second view' },
            ],
          },
          'strip',
        ),
        block('textImage', { body: { html: '<p>Side</p>' }, media, alt: 'Own alt' }, 'left'),
        block('quote', { quote: 'Q', author: 'A', source: '/en/about' }),
      ]);

      expect(root.querySelectorAll('bx-gallery-block .images img')).toHaveLength(2);
      expect(
        Array.from(root.querySelectorAll('bx-gallery-block .images img'), img =>
          img.getAttribute('alt'),
        ),
      ).toEqual(['First view', 'Second view']);
      expect(root.querySelectorAll('bx-gallery-block .images figcaption')).toHaveLength(1);
      expect(find(root, 'bx-gallery-block .images figcaption').textContent).toBe('Front');
      expect(find(root, 'bx-gallery-block').dataset['variant']).toBe('strip');
      expect(find(root, 'bx-text-image-block img').getAttribute('alt')).toBe('Own alt');
      expect(find(root, 'bx-text-image-block').dataset['variant']).toBe('left');
      expect(find(root, 'bx-quote-block blockquote').textContent).toContain('Q');
      expect(find(root, 'bx-quote-block a').getAttribute('href')).toBe('/en/about');
    });

    it.each(['live', 'replayed'])('opens gallery links in the viewer on a %s click', async mode => {
      polyfillDialog();
      const large = {
        alt: 'Library alt',
        variants: [
          { url: '/media/a/480.jpg', width: 480, height: 320, mime: 'image/jpeg' },
          { url: '/media/a/1600.jpg', width: 1600, height: 1067, mime: 'image/jpeg' },
        ],
      };
      const root = await render([
        block('gallery', {
          images: [
            { media: large, alt: 'First view', caption: 'Front' },
            { media: large, alt: 'Second view' },
          ],
        }),
      ]);
      const links = Array.from(
        root.querySelectorAll<HTMLAnchorElement>('bx-gallery-block figure > a:not(.original)'),
      );

      expect(links.map(link => link.getAttribute('href'))).toEqual([
        '/media/a/1600.jpg',
        '/media/a/1600.jpg',
      ]);
      const click = new MouseEvent('click', { bubbles: true, cancelable: true });
      if (mode === 'replayed') {
        click.preventDefault(); // Angular already cancelled anchor navigation during capture.
        replay(links[1], click);
      } else {
        links[1]?.dispatchEvent(click);
        expect(click.defaultPrevented).toBe(true);
      }
      TestBed.flushEffects();

      expect(find(root, 'bx-lightbox dialog').hasAttribute('open')).toBe(true);
      expect(find(root, 'bx-lightbox img').getAttribute('src')).toBe('/media/a/1600.jpg');
      expect(find(root, 'bx-lightbox figcaption').textContent).toBe('Second view');
      // a click with a modifier keeps the plain link
      const modified = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
      links[0]?.dispatchEvent(modified);
      expect(modified.defaultPrevented).toBe(false);
    });

    it('keeps the button label as plain text when a document is withdrawn', async () => {
      const root = await render([block('cta', { heading: 'Files', label: 'Archive', href: '' })]);
      const cta = find(root, 'bx-cta-block');

      expect(cta.textContent).toContain('Archive');
      expect(cta.querySelector('a')).toBeNull();
    });

    it('never renders a stored unsafe link of a button or a quote source', async () => {
      for (const bad of ['javascript:alert(1)', '//evil.example', 'http://x.example']) {
        const root = await render([
          block('cta', { heading: 'H', label: 'Go', href: bad }),
          block('quote', { quote: 'Q', source: bad }),
        ]);

        expect(root.querySelector('a')).toBeNull();
        expect(find(root, 'bx-cta-block h2').textContent).toBe('H');
        TestBed.resetTestingModule();
      }
      const ok = await render([
        block('cta', { heading: 'H', label: 'Go', href: 'https://x.example/a' }, 'secondary'),
      ]);

      expect(find(ok, 'bx-cta-block a').getAttribute('rel')).toBe('noopener noreferrer');
    });

    it('treats a mixed-case HTTPS scheme as external in a button and a quote source', async () => {
      const root = await render([
        block('cta', { heading: 'H', label: 'Go', href: 'HTTPS://outside.example/a' }),
        block('quote', { quote: 'Q', source: 'Https://outside.example/b' }),
        block('quote', { quote: 'Q', source: '/en/about' }),
      ]);
      const rels = Array.from(root.querySelectorAll('a')).map(a => a.getAttribute('rel'));

      expect(rels).toEqual(['noopener noreferrer', 'noopener noreferrer', null]);
    });

    it('frames only a listed provider, sandboxed, and nothing else', async () => {
      for (const bad of [
        'https://evil.example/embed/abcdefghijk',
        'http://www.youtube-nocookie.com/embed/abcdefghijk',
        'https://www.youtube-nocookie.com/embed/abcdefghijk?autoplay=1',
        'javascript:alert(1)',
        'assets/block-samples/workshop.mp4',
        'https://player.vimeo.com/video/12ab',
      ]) {
        const root = await render([block('embed', { url: bad, title: 'T' })]);

        expect(root.querySelector('iframe')).toBeNull();
        TestBed.resetTestingModule();
      }
      const root = await render([
        block('embed', { url: 'https://player.vimeo.com/video/123456', title: 'Film' }),
      ]);
      const frame = find<HTMLIFrameElement>(root, 'iframe');

      expect(frame.getAttribute('src')).toBe('https://player.vimeo.com/video/123456');
      expect(frame.getAttribute('sandbox')).toBe(
        'allow-scripts allow-same-origin allow-presentation',
      );
      expect(frame.getAttribute('title')).toBe('Film');
      expect(find(root, 'a.fallback').getAttribute('href')).toBe(
        'https://player.vimeo.com/video/123456',
      );
      expect(find(root, 'a.fallback').textContent).toContain('Vimeo');
      expect(frame.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
    });
  });
});
