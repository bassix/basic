import { execFileSync } from 'node:child_process';

import { Component, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  type ManagedGroupItem,
  type ManagedPublicPage,
  MediaApi,
  PublicModuleState,
  SiteApi,
} from '@basic/api';
import {
  type BlockComponent,
  headPictureSizes,
  PAGE_FRAME_OPTIONS,
  type PageFrameOptions,
  type PublicBlock,
  provideBlockComponents,
  RichText,
} from '@basic/components';
import { contentPageView } from '@basic/contexts/content/api';
import { FOOTER_OPTIONS } from '@basic/templates';
import { of } from 'rxjs';

import { DEMO_OPERATOR_PROVIDER } from '../../../pages-default/styleguide/contact/contact-demo';
import { RICH_TEXT_SAMPLE } from '../../../pages-default/styleguide/rich-text/rich-text-sample';
import { find } from '../../../testing/dom';
import markdownTables from '../../../testing/markdown-tables.json';
import { newsletterApi, newsletterProvider } from '../../../testing/newsletter';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { Comments } from '../../comments/public';
import { type ManagedView } from '../module';

import { ManagedPage } from './managed-page';

import layoutTokens from '#layout-tokens';

const media = {
  alt: 'A desk',
  variants: [{ url: '/media/desk.jpg', width: 1600, height: 900, mime: 'image/jpeg' }],
};
const child = (title: string, teaserMedia: ManagedGroupItem['teaserMedia']): ManagedGroupItem => ({
  id: title,
  kind: 'page',
  title,
  teaser: `About ${title}`,
  path: `/en/services/${title.toLowerCase()}`,
  teaserMedia,
});
const base = {
  locale: 'en',
  alternates: [],
  breadcrumbs: [
    { name: 'Home', path: '/en' },
    { name: 'Services', path: '/en/services' },
  ],
  total: 0,
  page: 1,
  pages: 1,
};
const content = (teaserMedia: typeof media | null): ManagedPublicPage =>
  ({
    ...base,
    id: 'services',
    kind: 'page',
    name: 'Services',
    path: 'services',
    href: '/en/services',
    listing: 'blog',
    items: [],
    children: [child('Hosting', media), child('Design', null)],
    content: {
      id: 'c',
      locale: 'en',
      title: 'Services',
      slug: 'services',
      excerpt: 'What we do',
      bodyHtml: '<p>Body text</p>',
      kind: 'page',
      publishedAt: null,
      teaserMediaId: null,
      teaserMedia,
      categoryIds: [],
      alternates: [],
      seo: { title: '', description: '', noindex: false, nofollow: false },
    },
  }) as unknown as ManagedPublicPage;
const group = {
  ...base,
  id: 'g',
  kind: 'group',
  name: 'Guides',
  path: 'guides',
  href: '/en/guides',
  listing: '',
  mode: 'overview',
  depth: 'first_level',
  content: null,
  children: [],
  items: [child('Alpha', null)],
} as unknown as ManagedPublicPage;

@Component({ selector: 'bx-test-actions', template: `<a href="/en/contact">Book</a>` })
class ActionsBlock implements BlockComponent {
  public readonly block = input.required<PublicBlock>();
}

@Component({ selector: 'bx-comments', template: '' })
class CommentsStub {
  public readonly post = input.required<string>();
}

@Component({ imports: [RichText], template: '<bx-rich-text [html]="sample" />' })
class StyleguideTableSpecimen {
  public readonly sample = RICH_TEXT_SAMPLE;
}

const withBlocks = (blocks: readonly unknown[]): ManagedPublicPage => {
  const page = content(media) as unknown as { content: Record<string, unknown> };

  page.content['blocks'] = blocks;

  return page as unknown as ManagedPublicPage;
};
const projectBlocks = provideBlockComponents(
  { 'x-actions': ActionsBlock, 'x-band': ActionsBlock },
  { 'x-actions': { span: 'head' }, 'x-band': { span: 'band', tone: 'muted' } },
);

async function render(
  data: ManagedPublicPage,
  frame: PageFrameOptions = {},
  extra: readonly unknown[] = [],
  home = false,
  placements: readonly string[] = ['home', 'contact'],
): Promise<HTMLElement> {
  const view: ManagedView = { status: 200, data, seo: {} };
  TestBed.configureTestingModule({
    providers: [
      ...(extra as []),
      provideRouter([]),
      provideCoreTexts(),
      newsletterProvider,
      { provide: FOOTER_OPTIONS, useValue: { newsletter: { placements } } },
      { provide: PAGE_FRAME_OPTIONS, useValue: frame },
      {
        provide: ActivatedRoute,
        useValue: { data: of({ page: view }), url: of(home ? [] : [{ path: 'services' }]) },
      },
      {
        provide: MediaApi,
        useValue: {
          byKey: () =>
            of({
              alt: 'Band',
              variants: [{ url: '/media/band.webp', width: 800, height: 400, mime: 'image/webp' }],
            }),
        },
      },
      {
        provide: SiteApi,
        useValue: { get: () => of({ blog: { view: 'grid' }, modules: ['newsletter', 'contact'] }) },
      },
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(ManagedPage);
  await settle(fixture);
  return fixture.nativeElement as HTMLElement;
}

const texts = (root: HTMLElement, selector: string): (string | undefined)[] =>
  Array.from(root.querySelectorAll(selector)).map(node => node.textContent?.trim());

function tableStyles(): HTMLStyleElement {
  // Jest normally strips SCSS. Compile the production stylesheet with the installed Sass/Tailwind pipeline so
  // this reproduction checks styles on the actual Angular DOM, including the style guide, rather than only tags.
  const css = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
      import * as sass from 'sass';
      import postcss from 'postcss';
      import tailwind from '@tailwindcss/postcss';
      const path = 'libs/core/components/rich-text/rich-text.scss';
      const css = [
        'libs/core/basics/_rich-text-tables.scss',
        path,
        'libs/core/components/rich-text/rich-text-editorial.scss',
      ].map(path => sass.compile(path).css).join('\\n');
      const result = await postcss([tailwind({ optimize: { minify: false } })])
        .process(css, { from: path });
      process.stdout.write(result.css);
    `,
    ],
    { encoding: 'utf8' },
  );
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  return style;
}

describe('ManagedPage', () => {
  it.each([false, true])(
    'retains the upstream comments gate with the v4 eyebrow and closing band, active=%s',
    async active => {
      TestBed.overrideComponent(ManagedPage, {
        remove: { imports: [Comments] },
        add: { imports: [CommentsStub] },
      });
      const source = content(null);
      if (source.kind !== 'page' || !source.content) throw new Error('Missing fixture content');
      const page: ManagedPublicPage = {
        ...source,
        kind: 'page',
        contentModel: 'v4',
        eyebrow: 'Journal',
        content: { ...source.content, kind: 'post' },
      };
      const root = await render(page, { closing: { titleKey: 'page.cta.title' } }, [
        {
          provide: PublicModuleState,
          useValue: { publicActive: (module: string) => of(module === 'contact' || active) },
        },
      ]);

      expect(root.querySelectorAll('.comments')).toHaveLength(active ? 1 : 0);
      expect(texts(root, 'bx-page-head .eyebrow')).toEqual(['Journal']);
      expect(find(root, '.closing h2').textContent).toBe("Let's talk");
    },
  );

  it('uses the v4 per-language eyebrow before the project fallback', async () => {
    const root = await render(
      { ...content(null), contentModel: 'v4', eyebrow: 'Journal' },
      { head: { eyebrow: { key: 'shell.home' } } },
    );
    expect(texts(root, 'bx-page-head .eyebrow')).toEqual(['Journal']);
  });

  it('renders the band on listings and topics, preserving bottom padding when excluded', async () => {
    for (const tag of [
      null,
      {
        id: 't',
        name: 'Topic',
        href: '/en/news/tag/topic',
        count: 1,
        slug: 'topic',
        alternates: [],
      },
    ]) {
      const page = {
        ...group,
        kind: 'listing',
        listing: 'news',
        tag,
        items: [],
      } as ManagedPublicPage;
      const root = await render(page, { closing: { titleKey: 'page.cta.title' } });
      expect(find(root, '.closing h2').textContent).toBe("Let's talk");
      TestBed.resetTestingModule();
      const excluded = await render(page, {
        closing: { titleKey: 'page.cta.title', on: ['page'] },
      });
      expect(excluded.querySelector('bx-contact-cta')).toBeNull();
      // The production bottom-padding rule applies only to a listing that is the last element.
      expect(find(excluded, '.listing').matches(':last-child')).toBe(true);
      TestBed.resetTestingModule();
    }
  });
  it('renders v4 listing intro blocks above the existing post cards and pagination', async () => {
    const listing = (width?: string): ManagedPublicPage =>
      contentPageView({
        id: 'listing',
        type: 'listing',
        locale: 'en',
        path: 'journal',
        href: '/en/journal',
        title: 'Journal',
        excerpt: 'Published introduction',
        teaserMedia: null,
        publishedAt: null,
        breadcrumbs: [],
        seo: {
          title: '',
          description: '',
          noindex: false,
          nofollow: false,
          canonicalPath: '/en/journal?page=2',
          alternates: [],
        },
        contents: [
          {
            id: 'intro',
            zone: 'main',
            blocks: [
              {
                id: 'intro-block',
                type: 'text',
                fields: { body: { html: '<p>Intro body</p>' }, ...(width && { width }) },
              },
            ],
          },
        ],
        children: [
          {
            id: 'post',
            type: 'post',
            locale: 'en',
            path: '/en/journal/how-we-test',
            title: 'How we test',
            excerpt: 'Post teaser',
            publishedAt: '2026-11-28T12:00:00Z',
            teaserMedia: null,
            tags: [],
            categories: [],
          },
        ],
        total: 25,
        page: 2,
        pages: 2,
      });
    const root = await render(listing());
    expect(root.querySelector('bx-page-head')?.textContent).toContain('Published introduction');
    expect(root.querySelector('bx-blocks')?.textContent).toContain('Intro body');
    // Heading, introduction and cards begin at one edge (issue 2789).
    expect(root.querySelector('bx-page-head')?.getAttribute('data-align')).toBe('content');
    expect(root.querySelector('bx-blocks')?.classList).toContain('edge');
    expect(root.querySelector('bx-blocks')?.hasAttribute('data-framed')).toBe(false);
    expect(root.querySelector('.post-card a')?.getAttribute('href')).toBe(
      '/en/journal/how-we-test',
    );
    expect(root.querySelector('.post-card')?.textContent).toContain('Post teaser');
    expect(root.querySelector('bx-pagination')).not.toBeNull();
    expect(root.querySelector('.article')).toBeNull();
    TestBed.resetTestingModule();

    // A wide block takes the wide column; the blocks beside it stay on the content edge.
    const wide = (await render(listing('wide'))).querySelector('bx-blocks');
    expect(wide?.getAttribute('data-edge')).toBe('content');
    expect(wide?.querySelector('section')?.getAttribute('data-span')).toBe('wide');
  });
  describe('styled table surface', () => {
    const selectors = ['table', 'th', 'td'];
    const properties = ['font-size', 'font-weight', 'border-bottom-width', 'padding-block'];
    const referenceStyles = new Map<string, Readonly<Record<string, string>>>();
    let stylesheet: HTMLStyleElement | undefined;

    beforeAll(async () => {
      // Render the style guide's shared specimen through its normal RichText surface. The catalogue itself is
      // covered by styleguide-rich-text.spec.ts; this comparison needs neither its ten examples nor their translations.
      stylesheet = tableStyles();
      try {
        TestBed.configureTestingModule({
          providers: [provideRouter([]), provideCoreTexts(), DEMO_OPERATOR_PROVIDER],
        });
        await useLanguage();
        const guide = TestBed.createComponent(StyleguideTableSpecimen);
        await settle(guide);
        const reference = (guide.nativeElement as HTMLElement).querySelector('table');
        if (!reference) throw new Error('Missing style guide reference');
        for (const selector of selectors) {
          const cell = selector === 'table' ? reference : reference.querySelector(selector);
          if (!cell) throw new Error('Missing reference table cell');
          const style = getComputedStyle(cell);
          referenceStyles.set(
            selector,
            Object.fromEntries(
              properties.map(property => [property, style.getPropertyValue(property)]),
            ),
          );
        }
      } finally {
        TestBed.resetTestingModule();
      }
    });

    afterAll(() => stylesheet?.remove());

    it.each(markdownTables)(
      'renders the API HTML of a $name through the styled table surface for Pages and posts',
      async table => {
        for (const kind of ['page', 'post'] as const) {
          const page = content(null);
          if (!page.content) throw new Error('Missing fixture content');
          const root = await render({
            ...page,
            children: [],
            content: {
              ...page.content,
              kind,
              bodyHtml: kind === 'post' ? table.html : '',
              blocks:
                kind === 'page'
                  ? [{ id: 'table', type: 'text', fields: { body: { html: table.html } } }]
                  : [],
            },
          });
          const region = root.querySelector('bx-rich-text .body.responsive-media > .table-scroll');
          expect(region?.querySelector('table')?.outerHTML).toBe(table.html.trim());
          expect(region?.getAttribute('tabindex')).toBe('0');
          expect(root.querySelectorAll('table')).toHaveLength(1);
          expect(root.querySelectorAll('bx-text-block')).toHaveLength(kind === 'page' ? 1 : 0);
          const rendered = region?.querySelector('table');
          if (!rendered) throw new Error('Missing rendered table');
          const actual = getComputedStyle(rendered);
          expect(actual.display).toBe('table');
          expect(actual.width).toBe('100%');
          expect(actual.borderCollapse).toBe('collapse');
          for (const selector of selectors) {
            const cell = selector === 'table' ? rendered : rendered.querySelector(selector);
            const referenceStyle = referenceStyles.get(selector);
            if (!cell || !referenceStyle) throw new Error('Missing table cell or reference style');
            const cellStyle = getComputedStyle(cell);
            for (const property of properties) {
              expect(cellStyle.getPropertyValue(property)).toBe(referenceStyle[property]);
            }
            if (selector !== 'table') expect(cellStyle.borderBottomWidth).toBe('1px');
          }
          for (const cell of rendered.querySelectorAll('[align]')) {
            expect(getComputedStyle(cell).textAlign).toBe(cell.getAttribute('align'));
          }
          TestBed.resetTestingModule();
        }
      },
    );
  });

  it.each([
    content(null),
    group,
    { ...group, kind: 'listing', items: [] } as unknown as ManagedPublicPage,
  ])(
    'places the newsletter before the closing CTA for every home kind, honoring the option and route',
    async page => {
      const root = await render(
        page,
        { bodyAlign: 'content', closing: { tone: 'dark', titleKey: 'cta.title' } },
        [],
        true,
      );
      const section = root.querySelector('.newsletter');
      expect(section?.classList.contains('column')).toBe(true);
      expect(section?.classList.contains('edge')).toBe(true);
      expect(section?.nextElementSibling?.tagName).toBe('BX-CONTACT-CTA');
      expect(section?.querySelector('#newsletter')).not.toBeNull();
      TestBed.resetTestingModule();
      newsletterApi.publicLists.mockClear();
      const disabled = await render(page, {}, [], true, []);
      expect(disabled.querySelector('bx-newsletter-section')).toBeNull();
      expect(newsletterApi.publicLists).not.toHaveBeenCalled();
      TestBed.resetTestingModule();
      const other = await render(page);
      expect(other.querySelector('bx-newsletter-section')).toBeNull();
      expect(newsletterApi.publicLists).not.toHaveBeenCalled();
    },
  );

  it('renders the blocks of a page instead of the body when it has blocks', async () => {
    const page = content(media) as unknown as { content: Record<string, unknown> };

    page.content['blocks'] = [
      { id: 'b1', type: 'text', fields: { body: { html: '<p>From a block</p>' } } },
    ];
    const root = await render(page as unknown as ManagedPublicPage);

    expect(root.querySelector('bx-blocks bx-text-block')?.textContent).toContain('From a block');
    expect(root.textContent).not.toContain('Body text');
  });

  it('shows one head with the lead and the hero, the text, the subpage cards and the contact band', async () => {
    const root = await render(content(media));

    expect(texts(root, 'h1')).toEqual(['Services']);
    expect(texts(root, 'bx-page-head .lead')).toEqual(['What we do']);
    expect(root.querySelector('bx-page-head [hero] img')?.getAttribute('src')).toBe(
      '/media/desk.jpg',
    );
    expect(root.querySelector('bx-rich-text')?.textContent).toContain('Body text');
    expect(texts(root, '#page-children')).toEqual(['In this section']);
    expect(texts(root, 'bx-page-card a')).toEqual(['Hosting', 'Design']);
    expect(texts(root, 'bx-page-card p')).toEqual(['About Hosting', 'About Design']);
    // only a child with a teaser image gets an image; there is no placeholder in a card
    expect(root.querySelectorAll('bx-page-card bx-blog-teaser')).toHaveLength(1);
    expect(root.querySelector('bx-contact-cta a')?.getAttribute('href')).toBe(
      '/en/contact#contact-form',
    );
  });

  it('has no hero and no card section without a teaser image and without subpages', async () => {
    const page = content(null);
    const root = await render({ ...page, children: [] });

    expect(root.querySelector('bx-page-head [hero]')).toBeNull();
    expect(root.querySelector('#page-children')).toBeNull();
    expect(root.querySelectorAll('bx-page-card')).toHaveLength(0);
  });

  it('lists the subpages of a Group as cards under the same head', async () => {
    const root = await render(group);
    expect(root.querySelector('bx-page-head')?.getAttribute('data-align')).toBe('content');

    expect(texts(root, 'bx-page-head h1')).toEqual(['Guides']);
    expect(texts(root, 'bx-page-card [role=heading]')).toEqual(['Alpha']);
    expect(root.querySelector('bx-page-card [role=heading]')?.getAttribute('aria-level')).toBe('3');
    expect(texts(root, '#page-children')).toEqual(['In this section']);
    expect(root.querySelector('section[aria-labelledby="page-children"] ul.cards')).not.toBeNull();
    expect(root.querySelector('bx-contact-cta')).not.toBeNull();
  });

  it('keeps the starter frame without options: no tone, tiles after the text, the contact box in the column', async () => {
    const root = await render(content(media));
    const order = [...root.querySelectorAll('bx-rich-text, #page-children')].map(n => n.tagName);

    expect(root.querySelector('bx-page-head')?.hasAttribute('data-tone')).toBe(false);
    expect(root.querySelector('bx-page-head .eyebrow')?.textContent?.trim()).toBe('');
    expect(texts(root, 'bx-breadcrumbs li')).toEqual(['Home', 'Services']);
    expect(order).toEqual(['BX-RICH-TEXT', 'H2']);
    expect(root.querySelector('bx-contact-cta')?.classList).toContain('column');
    expect(root.querySelector('bx-contact-cta .band')).not.toBeNull();
  });

  it('applies the head options: dark band, eyebrow from the section above, home step, content edge', async () => {
    const page = { ...content(media), breadcrumbs: [{ name: 'Services', path: '/en/services' }] };
    const root = await render(page, {
      head: {
        tone: 'dark',
        align: 'content',
        breadcrumbHome: true,
        eyebrow: { key: 'shell.home' },
      },
    });
    const head = root.querySelector('bx-page-head');

    expect(head?.getAttribute('data-tone')).toBe('dark');
    expect(head?.getAttribute('data-align')).toBe('content');
    expect(texts(root, 'bx-page-head .eyebrow')).toEqual(['Home']);
    expect(texts(root, 'bx-breadcrumbs li')).toEqual(['Home', 'Services']);
  });

  it('takes the name of the parent section as the eyebrow', async () => {
    const root = await render(content(media), { head: { eyebrow: 'parent' } });

    expect(texts(root, 'bx-page-head .eyebrow')).toEqual(['Home']);
  });

  it.each(['default', 'dark', 'dark-gradient'] as const)(
    'projects the post date into the %s head surface',
    async tone => {
      const source = content(null);
      if (!source.content) throw new Error('Missing post fixture');
      const page = {
        ...source,
        content: {
          ...source.content,
          kind: 'post' as const,
          publishedAt: '2026-12-02T09:00:00+00:00',
        },
      };
      const root = await render(
        {
          ...page,
          contentModel: 'v4',
          parentName: 'News',
          breadcrumbs: [
            { name: 'News', path: '/en/news' },
            { name: 'Guides', path: '/en/news/category/guides' },
            { name: 'Services', path: '/en/services' },
          ],
        },
        { head: { tone, eyebrow: 'parent' } },
      );
      expect(texts(root, 'bx-page-head .eyebrow')).toEqual(['News']);
      expect(texts(root, 'article bx-breadcrumbs li')).toEqual(['News', 'Guides', 'Services']);
      expect(root.querySelectorAll('article bx-breadcrumbs a')[1]?.getAttribute('href')).toBe(
        '/en/news/category/guides',
      );
      const head = root.querySelector('bx-page-head');

      expect(head?.getAttribute('data-surface')).toBe(tone === 'default' ? null : 'band-dark');
      expect(head?.querySelector('time')?.getAttribute('datetime')).toBe(page.content.publishedAt);
      expect(head?.querySelector('time')?.textContent?.trim()).not.toBe('');
      expect(root.querySelector('.body')?.closest('[data-surface]')).toBeNull();
    },
  );

  it('takes the top-level section as the eyebrow, also on the section page itself', async () => {
    const page = {
      ...content(media),
      breadcrumbs: [
        { name: 'Services', path: '/en/services' },
        { name: 'Hosting', path: '/en/services/hosting' },
      ],
    };

    expect(
      texts(await render(page, { head: { eyebrow: 'section' } }), 'bx-page-head .eyebrow'),
    ).toEqual(['Services']);
    TestBed.resetTestingModule();

    const own = { ...content(media), breadcrumbs: [{ name: 'Services', path: '/en/services' }] };

    expect(
      texts(await render(own, { head: { eyebrow: 'section' } }), 'bx-page-head .eyebrow'),
    ).toEqual(['Services']);
  });

  it.each([
    ['post', media, '<b>Coast</b>', true],
    ['post', media, '   ', false],
    ['post', null, 'No picture', false],
    ['page', media, 'Page caption', false],
  ] as const)(
    'shows only post text below a real lead picture (%s, %j, %s)',
    async (kind, picture, teaserCaption, visible) => {
      const source = content(picture);
      if (!source.content) throw new Error('Missing post fixture');
      const root = await render({ ...source, content: { ...source.content, kind, teaserCaption } });
      const caption = root.querySelector('bx-page-head figure figcaption');
      expect(caption?.textContent ?? null).toBe(visible ? teaserCaption : null);
      expect(root.querySelector('figcaption b')).toBeNull();
      expect(root.querySelector('bx-page-card figcaption')).toBeNull();
    },
  );

  it('shows the picture beside the title or not at all with head.media', async () => {
    const beside = await render(content(media), { head: { media: 'beside' } });

    expect(beside.querySelector('bx-page-head')?.getAttribute('data-media')).toBe('beside');
    expect(beside.querySelector('bx-page-head bx-blog-teaser[hero]')).not.toBeNull();
    TestBed.resetTestingModule();

    const none = await render(content(media), { head: { media: 'none' } });

    expect(none.querySelector('bx-page-head bx-blog-teaser[hero]')).toBeNull();
    expect(none.querySelector('bx-page-head')?.hasAttribute('data-media')).toBe(false);
  });

  it('never shows the subpage tiles with childTiles none', async () => {
    const root = await render(content(media), { childTiles: 'none' });

    expect(root.querySelector('#page-children')).toBeNull();
    expect(root.querySelector('bx-rich-text')).not.toBeNull();
  });

  it('puts the subpage tiles directly under the head', async () => {
    const root = await render(content(media), { childTiles: 'under-head' });
    const order = [...root.querySelectorAll('bx-page-head, #page-children, bx-rich-text')].map(
      n => n.tagName,
    );

    expect(order).toEqual(['BX-PAGE-HEAD', 'H2', 'BX-RICH-TEXT']);
  });

  const closing = {
    titleKey: 'shell.home',
    textKey: 'shell.contact',
    action: { labelKey: 'shell.contact', path: 'contact', query: { topic: 'quote' } },
    tone: 'dark',
  } as const;

  it('renders the closing band with the project wording and action, and refuses an unsafe picture', async () => {
    const root = await render(content(media), {
      closing: { ...closing, imageUrl: 'javascript:alert(1)' },
    });
    const cta = root.querySelector('bx-contact-cta');

    expect(cta?.classList).not.toContain('column');
    expect(cta?.getAttribute('data-closing')).toBe('dark');
    expect(texts(root, 'bx-contact-cta h2')).toEqual(['Home']);
    expect(cta?.querySelector('a')?.getAttribute('href')).toBe('/en/contact?topic=quote');
    expect(cta?.querySelector('img')).toBeNull();
  });

  it('shows the picture of the closing band when it is a safe path', async () => {
    const root = await render(content(media), {
      closing: { ...closing, imageUrl: '/media/band.jpg' },
    });

    expect(root.querySelector('bx-contact-cta img')?.getAttribute('src')).toBe('/media/band.jpg');
  });

  it('puts a block of the head frame into the head, under the lead, and not into the body', async () => {
    const root = await render(
      withBlocks([
        { id: 'a', type: 'x-actions', fields: {} },
        { id: 'b', type: 'text', fields: { body: { html: '<p>Text</p>' } } },
      ]),
      {},
      [projectBlocks],
    );

    expect(texts(root, 'bx-page-head .actions a')).toEqual(['Book']);
    expect(root.querySelectorAll('bx-blocks')).toHaveLength(2);
    expect(texts(root, 'article > bx-blocks a')).toEqual([]);
    expect(root.querySelector('article > bx-blocks')?.textContent).toContain('Text');
  });

  it('still renders the Markdown body when every block sits in the head', async () => {
    const root = await render(withBlocks([{ id: 'a', type: 'x-actions', fields: {} }]), {}, [
      projectBlocks,
    ]);

    expect(texts(root, 'bx-page-head .actions a')).toEqual(['Book']);
    expect(root.querySelector('article > .body bx-rich-text')?.textContent).toContain('Body text');
  });

  it('renders no actions area without a head block', async () => {
    const root = await render(content(media));

    expect(root.querySelector('bx-page-head .actions')).toBeNull();
  });

  it('sets the regular lead with head.lead', async () => {
    const regular = await render(content(media), { head: { lead: 'regular' } });

    expect(regular.querySelector('bx-page-head')?.getAttribute('data-lead')).toBe('regular');
    TestBed.resetTestingModule();

    const plain = await render(content(media));

    expect(plain.querySelector('bx-page-head')?.hasAttribute('data-lead')).toBe(false);
  });

  it('keeps the reading measure of the lead for a post and lets a Page fill its column, whatever its listing', async () => {
    const page = content(media) as unknown as { listing: string; content: Record<string, unknown> };

    expect(page.listing).toBe('blog');
    expect(
      (await render(page as unknown as ManagedPublicPage))
        .querySelector('bx-page-head')
        ?.hasAttribute('data-measure'),
    ).toBe(false);
    TestBed.resetTestingModule();

    // a publication date alone does not make a post: only kind does
    page.content['publishedAt'] = '2026-11-01T10:00:00+00:00';
    expect(
      (await render(page as unknown as ManagedPublicPage))
        .querySelector('bx-page-head')
        ?.hasAttribute('data-measure'),
    ).toBe(false);
    TestBed.resetTestingModule();

    page.content['kind'] = 'post';
    const post = await render(page as unknown as ManagedPublicPage);

    expect(post.querySelector('bx-page-head')?.hasAttribute('data-measure')).toBe(true);
  });

  it('starts the reading column on the content edge with bodyAlign, for blocks and for the text', async () => {
    const blocks = withBlocks([{ id: 'b', type: 'text', fields: { body: { html: '<p>T</p>' } } }]);
    const edge = await render(blocks, { bodyAlign: 'content' });

    expect(edge.querySelector('bx-blocks')?.getAttribute('data-edge')).toBe('content');
    expect(edge.querySelector('bx-blocks')?.hasAttribute('data-framed')).toBe(true);
    TestBed.resetTestingModule();

    const text = await render(content(media), { bodyAlign: 'content' });

    expect(text.querySelector('.body')?.classList).toContain('edge');
    TestBed.resetTestingModule();

    const plain = await render(blocks);

    expect(plain.querySelector('bx-blocks')?.hasAttribute('data-edge')).toBe(false);
    expect(plain.querySelector('bx-blocks')?.hasAttribute('data-framed')).toBe(false);
  });

  it('opens the frame for a wide block and only for it', async () => {
    const text = (width: string) => ({
      id: width,
      type: 'text',
      fields: { body: { html: '<p>T</p>' }, width },
    });
    const wide = await render(withBlocks([text('normal'), text('wide')]));

    expect(
      [...wide.querySelectorAll('bx-blocks > section')].map(s => s.getAttribute('data-span')),
    ).toEqual(['column', 'wide']);
    TestBed.resetTestingModule();

    const plain = await render(withBlocks([text('normal')]));

    expect(plain.querySelector('bx-blocks')?.hasAttribute('data-framed')).toBe(false);
  });

  it('takes the band padding from the section tokens only with bandSpacing section', async () => {
    const blocks = withBlocks([{ id: 'b', type: 'x-band', fields: {} }]);
    const tokens = await render(blocks, { bandSpacing: 'section' }, [projectBlocks]);

    expect(tokens.querySelector('bx-blocks')?.getAttribute('data-spacing')).toBe('section');
    TestBed.resetTestingModule();

    const plain = await render(blocks, {}, [projectBlocks]);

    expect(plain.querySelector('bx-blocks')?.hasAttribute('data-spacing')).toBe(false);
  });

  it('lazy-loads the closing band picture with its size and candidates when the project gives them', async () => {
    const root = await render(content(media), {
      closing: {
        ...closing,
        imageUrl: '/media/band-1600.webp',
        imageWidth: 1600,
        imageHeight: 600,
        imageSrcset: '/media/band-800.webp 800w, /media/band-1600.webp 1600w',
      },
    });
    const img = root.querySelector('bx-contact-cta img');

    expect(img?.getAttribute('loading')).toBe('lazy');
    expect([img?.getAttribute('width'), img?.getAttribute('height')]).toEqual(['1600', '600']);
    expect(img?.getAttribute('srcset')).toBe(
      '/media/band-800.webp 800w, /media/band-1600.webp 1600w',
    );
    expect(img?.getAttribute('sizes')).toBe('100vw');
    TestBed.resetTestingModule();

    const unsafe = await render(content(media), {
      closing: {
        ...closing,
        imageUrl: '/media/band.jpg',
        imageSrcset: '/media/a.jpg 800w, javascript:alert(1) 1600w',
      },
    });
    const plain = unsafe.querySelector('bx-contact-cta img');

    expect(plain?.getAttribute('loading')).toBe('lazy');
    expect(plain?.hasAttribute('srcset')).toBe(false);
    expect(plain?.hasAttribute('width')).toBe(false);
  });

  it('sets the language of the second line of the closing band only when the project names one', async () => {
    const withLang = await render(content(media), {
      closing: { ...closing, secondLineKey: 'shell.home', secondLineLang: 'en' },
    });

    expect(withLang.querySelector('bx-contact-cta .second')?.getAttribute('lang')).toBe('en');
    TestBed.resetTestingModule();

    const without = await render(content(media), {
      closing: { ...closing, secondLineKey: 'shell.home' },
    });

    expect(without.querySelector('bx-contact-cta .second')?.hasAttribute('lang')).toBe(false);
  });

  it('derives the head picture sizes from the head options', async () => {
    const below = await render(content(media), {});

    expect(below.querySelector('bx-page-head source')?.getAttribute('sizes')).toBe(
      headPictureSizes('below', 6, layoutTokens),
    );
    TestBed.resetTestingModule();

    const beside = await render(content(media), { head: { media: 'beside', mediaSpan: 4 } });

    expect(beside.querySelector('bx-page-head source')?.getAttribute('sizes')).toBe(
      headPictureSizes('beside', 4, layoutTokens),
    );
    TestBed.resetTestingModule();

    const later = await render(content(media), {
      head: { media: 'beside', mediaSpan: 6, mediaBreakpoint: 'lg' },
    });

    expect(later.querySelector('bx-page-head source')?.getAttribute('sizes')).toBe(
      headPictureSizes('beside', 6, layoutTokens, 'lg'),
    );
  });

  it('adds a second line and an icon on the action to the closing band', async () => {
    const root = await render(content(media), {
      closing: {
        ...closing,
        secondLineKey: 'shell.home',
        action: { ...closing.action, icon: 'arrow_forward' },
      },
    });
    const cta = root.querySelector('bx-contact-cta');

    expect(texts(root, 'bx-contact-cta .second')).toEqual(['Home']);
    expect(cta?.querySelector('a bx-icon')).not.toBeNull();
  });

  it('passes the picture shape and the beside width of head options on to the head', async () => {
    const root = await render(content(media), {
      head: { media: 'beside', mediaRatio: '6/5', mediaSpan: 5 },
    });

    expect(root.querySelector('bx-page-head')?.getAttribute('data-media-span')).toBe('5');
    expect(root.querySelector('bx-page-head bx-blog-teaser')?.getAttribute('data-ratio')).toBe(
      '6/5',
    );
    TestBed.resetTestingModule();

    const plain = await render(content(media), { head: { media: 'beside' } });

    expect(plain.querySelector('bx-page-head')?.hasAttribute('data-media-span')).toBe(false);
    expect(plain.querySelector('bx-page-head bx-blog-teaser')?.hasAttribute('data-ratio')).toBe(
      false,
    );
  });
});

describe('ManagedPage compact head', () => {
  it.each(['below', 'md', 'lg'] as const)(
    'forwards the %s stacked picture policy while preserving alt, dimensions and responsive sizes',
    async placement => {
      const head = {
        media: placement === 'below' ? ('below' as const) : ('beside' as const),
        mediaBreakpoint: placement === 'below' ? ('md' as const) : placement,
        mediaStackedHeight: 'compact' as const,
        breadcrumbDensity: 'compact' as const,
        breadcrumbTone: 'muted' as const,
      };
      const root = await render(content(media), { head });
      const teaser = root.querySelector('bx-page-head bx-blog-teaser');
      expect(root.querySelector('bx-page-head')?.getAttribute('data-media-stacked')).toBe(
        'compact',
      );
      expect(root.querySelector('bx-page-head')?.getAttribute('data-media-frame')).toBe('rounded');
      expect(teaser?.querySelector('img')?.getAttribute('alt')).toBe('A desk');
      expect(teaser?.querySelector('img')?.getAttribute('width')).toBe('1600');
      expect(teaser?.querySelector('img')?.getAttribute('height')).toBe('900');
      expect(teaser?.querySelector('source')?.getAttribute('sizes')).toBe(
        headPictureSizes(head.media, 6, layoutTokens, head.mediaBreakpoint),
      );
      expect(root.querySelector('bx-breadcrumbs')?.getAttribute('data-density')).toBe('compact');
      expect(root.querySelector('bx-breadcrumbs')?.getAttribute('data-link-tone')).toBe('muted');
      TestBed.resetTestingModule();
      const empty = await render(content(null), { head });
      expect(empty.querySelector('bx-page-head .wide')?.children).toHaveLength(0);
    },
  );
});

describe('ManagedPage topics', () => {
  const tags = ['Zebra', 'Apple', 'SEO', 'Other'].map(name => ({
    id: name,
    name,
    slug: name.toLowerCase(),
    href: '/en/blog/tag/' + name.toLowerCase(),
    count: 3,
  }));
  it.each(['v3', 'v4'] as const)(
    'puts %s article topics after the body and keeps unlinked tags as labels',
    async model => {
      const page = content(null);
      if (!page.content) throw new Error('Missing fixture content');
      const root = await render(
        {
          ...page,
          ...(model === 'v4' ? { contentModel: 'v4' } : {}),
          content: {
            ...page.content,
            kind: 'post',
            tags: [...tags, { id: 'label', name: 'No listing', slug: 'no-listing', href: null }],
            categories: [
              {
                id: 'guides',
                name: 'Guides',
                slug: 'guides',
                href: '/en/blog/category/books/guides',
              },
              { id: 'category', name: 'Category without a listing', slug: 'category', href: null },
            ],
          },
        },
        { bodyAlign: 'content' },
      );
      expect(texts(root, 'article footer h2')).toEqual(['Topics']);
      expect(texts(root, 'article footer .label')).toEqual([
        'Apple',
        'Category without a listing',
        'Guides',
        'No listing',
        'Other',
        'SEO',
        'Zebra',
      ]);
      expect(root.querySelectorAll('article footer a')).toHaveLength(5);
      expect(
        root.querySelector('article footer a[href="/en/blog/category/books/guides"]')?.textContent,
      ).toContain('Guides');
      expect(root.querySelector('article footer')?.classList).toContain('edge');
      expect(
        [...root.querySelectorAll('article > .body, article > footer')].map(node => node.tagName),
      ).toEqual(['DIV', 'FOOTER']);
    },
  );

  it.each(['tag', 'category'])(
    'shows the %s head and breadcrumb with tag-only chips without nesting teaser links',
    async kind => {
      const page = content(null);
      if (!page.content) throw new Error('Missing fixture content');
      const selected = {
        id: kind === 'tag' ? 'SEO' : 'category',
        name: kind === 'tag' ? 'SEO' : 'Guides',
        slug: kind === 'tag' ? 'seo' : 'guides',
        count: 3,
        href: kind === 'tag' ? '/en/blog/tag/seo' : '/en/blog/category/guides',
        alternates: [],
      };
      const root = await render({
        ...page,
        kind: 'listing',
        content: null,
        name: 'Blog',
        href: selected.href,
        breadcrumbs: [
          { name: 'Blog', path: '/en/blog' },
          ...(kind === 'category' ? [{ name: selected.name, path: selected.href }] : []),
        ],
        tags,
        tag: selected,
        items: [
          {
            ...page.content,
            title: 'Guide',
            tags,
            categories: [{ id: 'category', name: 'Guides', slug: 'guides' }],
            path: '/en/blog/guide',
            pageId: 'guide',
          },
        ],
        total: 3,
      } as ManagedPublicPage);
      expect(texts(root, 'h1')).toEqual([selected.name]);
      expect(texts(root, 'bx-page-head .lead')).toEqual(['Posts on this topic: 3']);
      expect(texts(root, 'bx-breadcrumbs li')).toEqual(['Blog', selected.name]);
      expect(texts(root, 'nav[aria-label="Filter posts by topic"] bx-chip .label')).toEqual([
        'All',
        'Zebra',
        'Apple',
        'SEO',
        'Other',
      ]);
      expect(
        root.querySelector('nav[aria-label="Filter posts by topic"] a')?.getAttribute('href'),
      ).toBe('/en/blog');
      expect(
        root.querySelector('nav a[aria-current="page"]')?.getAttribute('aria-label') ?? null,
      ).toBe(kind === 'tag' ? 'SEO, posts: 3' : null);
      expect(texts(root, '.teaser-topics .label')).toEqual(
        kind === 'tag' ? ['SEO', 'Apple', 'Other'] : ['Apple', 'Other', 'SEO'],
      );
      expect(root.querySelector('.more-topics')?.textContent).toContain('+1');
      expect(root.querySelector('.more-topics .sr-only')?.textContent).toBe('and 1 more topic');
      expect(root.querySelectorAll('.post-card a a')).toHaveLength(0);
      expect(root.querySelector('.post-card h2 a')?.getAttribute('href')).toBe('/en/blog/guide');
      expect(root.querySelector('.teaser-topics a')?.getAttribute('href')).toBe(
        kind === 'tag' ? '/en/blog/tag/seo' : '/en/blog/tag/apple',
      );
    },
  );

  it.each(['group', 'listing', 'tag'] as const)(
    'keeps the real managed %s paginator page-only with native context-preserving links',
    async kind => {
      const page = content(null);
      if (!page.content) throw new Error('Missing fixture content');
      const path = kind === 'group' ? 'en/guides' : `en/blog${kind === 'tag' ? '/tag/seo' : ''}`;
      const data: ManagedPublicPage =
        kind === 'group'
          ? { ...group, page: 2, pages: 3, total: 60 }
          : ({
              ...page,
              kind: 'listing',
              content: null,
              href: `/${path}`,
              tags,
              tag: kind === 'tag' ? { ...tags[0], alternates: [] } : null,
              items: [{ ...page.content, path: '/en/blog/guide', pageId: 'guide' }],
              page: 2,
              pages: 3,
              total: 60,
            } as ManagedPublicPage);
      const view: ManagedView = { status: 200, data, seo: {} };
      TestBed.configureTestingModule({
        providers: [
          provideCoreTexts(),
          provideRouter([{ path, component: ManagedPage, data: { page: view } }]),
          { provide: FOOTER_OPTIONS, useValue: { newsletter: { placements: [] } } },
          { provide: SiteApi, useValue: { get: () => of({ blog: { view: 'grid' } }) } },
        ],
      });
      await useLanguage();
      const harness = await RouterTestingHarness.create(`/${path}?page=2&campaign=keep#posts`);
      await settle(harness.fixture);
      const root = harness.routeNativeElement;
      const footer = root?.querySelector('bx-pagination');
      if (!footer) throw new Error('Missing public paginator');
      expect(footer.querySelector('nav')?.parentElement).toBe(footer);
      expect(footer.querySelector('nav')?.getAttribute('aria-label')).toBe('Blog pages');
      expect(footer.querySelector('[aria-current=page]')?.textContent?.trim()).toBe('2');
      expect(footer.querySelector('.footer, select, button, .range, .page-status')).toBeNull();
      expect(
        [...footer.querySelectorAll('a[href]')].map(link => link.getAttribute('href')),
      ).toEqual([1, 1, 2, 3, 3].map(number => `/${path}?page=${number}&campaign=keep#posts`));
      const next = footer.querySelector<HTMLAnchorElement>('li:last-child a');
      if (!next) throw new Error('Missing public next link');
      next.click();
      await settle(harness.fixture);
      expect(TestBed.inject(Router).url).toBe(`/${path}?page=3&campaign=keep#posts`);
    },
  );

  it.each([
    [false, '/en/journal/articles'],
    [true, '/en/journal/articles'],
    [true, '/en/journal/articles?page=2'],
    [true, '/en/journal/articles/tag/seo'],
    [true, '/en/journal/articles/tag/seo?page=2'],
  ])(
    'links All to the listing from href %s, %s, independently of breadcrumbs',
    async (tagged, href) => {
      const page = content(null);
      if (!page.content) throw new Error('Missing fixture content');
      const root = await render({
        ...page,
        kind: 'listing',
        content: null,
        href,
        breadcrumbs: [{ name: 'Journal', path: '/en/journal' }],
        tags,
        tag: tagged ? { ...tags[0], alternates: [] } : null,
        items: [{ ...page.content, path: '/en/journal/articles/guide', pageId: 'guide' }],
      } as ManagedPublicPage);

      const all = root.querySelector('nav[aria-label="Filter posts by topic"] a');
      expect(all?.getAttribute('href')).toBe('/en/journal/articles');
      expect(all?.getAttribute('aria-current')).toBe(tagged ? null : 'page');
    },
  );
});
