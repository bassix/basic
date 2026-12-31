import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { type Type } from '@angular/core';
import {
  type ComponentFixture,
  DeferBlockBehavior,
  DeferBlockState,
  TestBed,
} from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { ThemeService, provideBlockComponents, TextBlock } from '@basic/components';

import { settle } from '../../../testing/settle';
import { itStarter } from '../../../testing/starter-themes';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { expectColorRoles } from '../colors/expect-color-roles';
import { STYLEGUIDE_LOADERS } from '../styleguide-catalogue';
import { DEFAULT_PRESET, STYLEGUIDE_DATA } from '../styleguide-data';
import { STYLEGUIDE_PAGES, type StyleguidePageEntry } from '../styleguide-pages';

function pageOf(key: string): StyleguidePageEntry {
  const page = STYLEGUIDE_PAGES.find(item => item.key === key);

  if (page === undefined) {
    throw new Error(`no page ${key}`);
  }

  return page;
}

const BASICS = pageOf('basics');

/** The address of a page; a bare `#anchor` would resolve against <base href="/"> (the start page). */
const pathOf = (page: StyleguidePageEntry): string =>
  page.path === '' ? '/en/styleguide' : `/en/styleguide/${page.path}`;

async function render(
  page: StyleguidePageEntry = BASICS,
  withModules = true,
): Promise<{ fixture: ComponentFixture<unknown>; root: HTMLElement }> {
  TestBed.configureTestingModule({
    deferBlockBehavior: DeferBlockBehavior.Manual,
    providers: [
      provideHttpClient(),
      ...(page.key === 'templates' ? [provideHttpClientTesting()] : []),
      provideBlockComponents({ 'x-demo': TextBlock }),
      provideRouter([{ path: '**', children: [] }]),
      provideCoreTexts(),
    ],
  });
  await useLanguage();
  await TestBed.inject(Router).navigateByUrl(pathOf(page));
  const component = (await STYLEGUIDE_LOADERS[page.path]?.()) as Type<unknown>;
  const fixture = TestBed.createComponent(component);
  if (page.key === 'templates') {
    const modules = withModules ? [{ id: 'website', state: 'on' }] : [];
    TestBed.inject(HttpTestingController)
      .expectOne(request => request.url.endsWith('/site'))
      .flush({ home: { paths: {}, modules } });
    await settle(fixture);
  }

  for (const block of await fixture.getDeferBlocks()) {
    await block.render(DeferBlockState.Complete);
  }
  await fixture.whenStable();
  fixture.detectChanges();

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

afterEach(() => {
  document.documentElement.removeAttribute('data-scheme');
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('style');
  document.cookie = 'bx_scheme=; Path=/; Max-Age=0';
  document.cookie = 'bx_theme=; Path=/; Max-Age=0';
});

// Every test renders a whole page of the style guide, and the first one of a page also compiles it. On a loaded CI
// runner the former one-page style guide took 40 to 80 s for this file (6 s locally). The limit is raised for it.
jest.setTimeout(30_000);

describe('the pages of the style guide', () => {
  it('demonstrates scenes that share the sign of the page on the media page', async () => {
    const { fixture, root } = await render(pageOf('media'));
    expect(
      root.querySelectorAll(
        '#motion [data-motion-example=page] bx-motion[data-motion-control-mode=page]',
      ),
    ).toHaveLength(2);
    expect(root.querySelector('#motion bx-motion-pause')).toBeNull();
    // Only the ticker has a strip, because its words run through the corner of the scene.
    expect(
      [...root.querySelectorAll('#motion .control-strip')].map(
        scene => scene.querySelector('[bxMotionPart]')?.className,
      ),
    ).toEqual(['ticker', 'ticker']);
    expect(root.querySelectorAll('#motion bx-motion')).not.toHaveLength(0);
    expect(root.querySelector('#motion bx-motion .controls')).toBeNull();
    for (const [index, option] of ['overlay', 'backdrop', 'stagger'].entries()) {
      root.querySelectorAll<HTMLButtonElement>('#motion [role=tab]')[index + 2]?.click();
      await fixture.whenStable();
      fixture.detectChanges();
      const example = root.querySelector(`#motion [data-motion-example=${option}]`);
      expect(root.querySelector('bx-motion-pause')).toBeNull();
      expect(example?.querySelector('.when')?.textContent).toContain(
        option === 'stagger'
          ? 'document order'
          : option === 'backdrop'
            ? 'clickable'
            : 'clear corner',
      );
      expect(example?.querySelector('pre code')?.textContent).toContain(
        option === 'stagger' ? 'stagger: 1' : 'control="overlay"',
      );
      expect(example?.querySelectorAll('bx-motion')).toHaveLength(2);
      if (option === 'backdrop')
        expect(example?.querySelectorAll('bx-motion.backdrop')).toHaveLength(2);
      if (option === 'stagger')
        expect(
          example?.querySelector('bx-motion')?.querySelectorAll('[bxMotionPart="pulse"]'),
        ).toHaveLength(4);
    }
  });

  it('has a loader for every page and a page for every loader', () => {
    expect(Object.keys(STYLEGUIDE_LOADERS).sort()).toEqual(
      STYLEGUIDE_PAGES.map(page => page.path).sort(),
    );
  });

  it('has unique section ids across all pages', () => {
    const anchors = STYLEGUIDE_PAGES.flatMap(page => page.sections.map(item => item.anchor));

    expect(new Set(anchors).size).toBe(anchors.length);
  });

  it.each([
    ['data', ['content-page-compact']],
    ['forms', ['forms-radio-layout']],
    ['features', ['block-examples', 'page-list', 'contents-workspace']],
    [
      'templates',
      [
        'admin-forbidden',
        'shells-auth',
        'site-header-phone',
        'site-footer-options',
        'site-header-compact-phone',
        'admin-palette',
        'starter-topics',
        'starter-pictures',
      ],
    ],
  ] as const)('%s: appends option examples after the established sections', (key, anchors) => {
    expect(
      pageOf(key)
        .sections.slice(-anchors.length)
        .map(section => section.anchor),
    ).toEqual(anchors);
  });

  it('omits the starter topics link and example when the site supplies no modules', async () => {
    const { root } = await render(pageOf('templates'), false);
    expect(root.querySelector('#starter-topics')).toBeNull();
    expect(root.querySelector('bx-styleguide-toc a[href$="#starter-topics"]')).toBeNull();
    expect(root.querySelector('#starter-pictures')).toBeNull();
    expect(root.querySelector('bx-styleguide-toc a[href$="#starter-pictures"]')).toBeNull();
  });

  it.each(STYLEGUIDE_PAGES.map(page => [page.key, page] as const))(
    '%s: the page heading, the sections of the registry in their order with heading, "When to use", example and code, no bare fragment link',
    async (key, page) => {
      const { root } = await render(page);
      // Build-outs with starter presentation disabled generate an empty topic catalogue.
      const sections =
        key === 'templates' && !('modules' in (await import('#starter-topics/en')).default)
          ? page.sections.filter(item => !item.anchor.startsWith('starter-'))
          : page.sections;
      const english = (await import('@basic/i18n/en/styleguide.json')).default as {
        pages: Record<string, { title: string }>;
      };

      // the type specimens of Basics show an h1 too; the page heading is the one of the intro
      expect(root.querySelectorAll('.intro h1')).toHaveLength(1);
      expect(root.querySelector('.intro h1')?.textContent).toBe(english.pages[key]?.title);
      expect(
        Array.from(root.querySelectorAll('bx-styleguide-section > section'), item => item.id),
      ).toEqual(sections.map(item => item.anchor));

      if (key === 'forms') {
        expect(
          root.querySelector(
            'bx-styleguide-forms + bx-styleguide-form-examples + bx-styleguide-upload',
          ),
        ).not.toBeNull();
      }

      for (const { anchor } of sections) {
        const section = root.querySelector(`bx-styleguide-section > section#${anchor}`);

        // every section of every page: a translated heading, a "When to use" line, an example and collapsible code
        expect({
          anchor,
          heading: (section?.querySelector('h2')?.textContent?.trim().length ?? 0) > 3,
          key: section?.querySelector('h2')?.textContent?.includes('styleguide.'),
          when: (section?.querySelector('.when')?.textContent?.trim().length ?? 0) > 20,
          example: (section?.querySelector('.example')?.children.length ?? 0) > 0,
          code: (section?.querySelector('details pre code')?.textContent?.length ?? 0) > 10,
        }).toEqual({ anchor, heading: true, key: false, when: true, example: true, code: true });
      }

      // the sidebar lists the sections of this page under it, as links on this page
      expect(
        Array.from(root.querySelectorAll('bx-styleguide-toc .sections a'), link =>
          link.getAttribute('href'),
        ),
      ).toEqual(sections.map(item => `${pathOf(page)}#${item.anchor}`));

      const bare = Array.from(root.querySelectorAll('a[href]'))
        .map(link => link.getAttribute('href') ?? '')
        .filter(href => href.startsWith('#') && href !== '#');

      expect(bare).toEqual([]);
    },
  );

  it.each(['components', 'features'])(
    'places the reusable media picker only in components: %s',
    async key => {
      const { root } = await render(pageOf(key));

      expect(root.querySelectorAll('bx-media-picker-demo')).toHaveLength(
        key === 'components' ? 1 : 0,
      );
      if (key === 'components') {
        expect(
          root.querySelectorAll(
            'bx-styleguide-library + bx-media-picker-demo + bx-styleguide-guides',
          ),
        ).toHaveLength(1);
      }
    },
  );

  it('shows the planned customer area as a teaser of the minimal account, without a link', async () => {
    const { root } = await render(pageOf('applications'));
    const teaser = root.querySelector('[data-testid="customer-area"]');

    expect(teaser?.querySelector('bx-badge')?.textContent?.trim()).toBe('Planned');
    expect(
      Array.from(teaser?.querySelectorAll('.scope li') ?? [], item => item.textContent?.trim()),
    ).toEqual([
      'Register with e-mail confirmation (double opt-in), sign in and sign out.',
      'Forgotten password and change of password.',
      'The own profile: name and e-mail address.',
      "Delete the account and export one's data (GDPR).",
    ]);
    expect(teaser?.querySelector('a')).toBeNull();
    expect(teaser?.textContent).toContain('no orders, no payments');
  });

  it('shows every color role in light and dark with the contrast value of the report', async () => {
    const { root } = await render();
    expectColorRoles(root, DEFAULT_PRESET);
  });
});

describe('theme choice on the page', () => {
  const attribute = (): string | null => document.documentElement.getAttribute('data-theme');
  const pressedOf = (root: HTMLElement): string[] =>
    Array.from(root.querySelectorAll<HTMLElement>('#themes article.panel header bx-button button'))
      .filter(button => button.getAttribute('aria-pressed') === 'true')
      .map(button => button.closest('article')?.querySelector('h3')?.textContent?.trim() ?? '');

  it('has no color preset fieldset any more: the themes section is the one place to choose', async () => {
    const { root } = await render();

    expect(root.querySelector('fieldset.presets')).toBeNull();
    expect(root.querySelector('input[name="preset"]')).toBeNull();
    expect(root.querySelectorAll('#themes article.panel header bx-button button')).toHaveLength(
      STYLEGUIDE_DATA.presets.length,
    );
  });

  itStarter(
    'shows the real theme of the page as pressed and the matching role colors',
    async () => {
      document.cookie = 'bx_theme=sunset; Path=/';

      const { root } = await render();

      expect(pressedOf(root)).toEqual(['Sunset']);
      expect(attribute()).toBe('sunset');
      expect(root.querySelector('#basics-color-roles tbody tr td code')?.textContent).toBe(
        STYLEGUIDE_DATA.presets.find(preset => preset.id === 'sunset')?.schemes.light['primary']
          ?.hex,
      );
    },
  );

  it('starts with the default theme pressed', async () => {
    const { root } = await render();

    expect(pressedOf(root)).toEqual(['Basic']);
    expect(attribute()).toBe('basic');
  });

  itStarter(
    'choosing a panel switches the theme of the page and remembers it in the cookie',
    async () => {
      const { fixture, root } = await render();

      root
        .querySelectorAll<HTMLElement>('#themes article.panel header bx-button button')[1]
        ?.click();
      await fixture.whenStable();
      fixture.detectChanges();

      const second = STYLEGUIDE_DATA.presets[1];

      expect(attribute()).toBe(second?.id);
      expect(TestBed.inject(ThemeService).theme()).toBe(second?.id);
      expect(document.cookie).toContain(`bx_theme=${second?.id}`);
      expect(pressedOf(root)).toEqual(['Indigo']);
      expect(root.querySelector('#basics-color-roles tbody tr td code')?.textContent).toBe(
        second?.schemes.light['primary']?.hex,
      );
    },
  );

  itStarter(
    'follows a theme chosen elsewhere (the switcher of the header) and writes no storage',
    async () => {
      const { fixture, root } = await render();
      const setItem = jest.spyOn(Storage.prototype, 'setItem');

      TestBed.inject(ThemeService).chooseTheme('terracotta');
      await fixture.whenStable();
      fixture.detectChanges();

      expect(pressedOf(root)).toEqual(['Terracotta']);
      expect(setItem).not.toHaveBeenCalled();

      setItem.mockRestore();
    },
  );
});
