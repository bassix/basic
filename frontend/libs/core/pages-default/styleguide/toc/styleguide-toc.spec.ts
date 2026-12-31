import { ViewportScroller } from '@angular/common';
import { Component, PendingTasks } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { provideTransloco } from '@jsverse/transloco';

import { find } from '../../../testing/dom';
import { FakeIntersectionObserver } from '../../../testing/intersection-observer';
import { type StyleguidePageEntry } from '../styleguide-pages';

import { StyleguideToc } from './styleguide-toc';

const PAGES: readonly StyleguidePageEntry[] = [
  { path: '', key: 'overview', sections: [] },
  {
    path: 'basics',
    key: 'basics',
    sections: [
      { anchor: 'one', titleKey: 'title.one' },
      { anchor: 'two', titleKey: 'title.two' },
      { anchor: 'three', titleKey: 'title.three' },
    ],
  },
  { path: 'components', key: 'components', sections: [{ anchor: 'four', titleKey: 'title.four' }] },
  {
    path: 'components/actions',
    key: 'actions',
    parent: 'components',
    sections: [{ anchor: 'five', titleKey: 'title.five' }],
  },
];

@Component({
  imports: [StyleguideToc],
  template: `<bx-styleguide-toc [pages]="pages" current="basics" /><button id="outside" type="button">Outside</button>`,
})
class Host {
  public readonly pages = PAGES;
}

const button = (root: HTMLElement): HTMLButtonElement =>
  find<HTMLButtonElement>(root, 'button.toggle');
const panel = (root: HTMLElement): HTMLElement => find(root, '#styleguide-toc-panel');
const isOpen = (root: HTMLElement): boolean => panel(root).classList.contains('open');
const links = (root: HTMLElement): HTMLAnchorElement[] =>
  Array.from(root.querySelectorAll<HTMLAnchorElement>('#styleguide-toc-panel .sections a'));
const pageLinks = (root: HTMLElement): HTMLAnchorElement[] =>
  Array.from(root.querySelectorAll<HTMLAnchorElement>('#styleguide-toc-panel a.page'));
const current = (root: HTMLElement): string[] =>
  links(root)
    .filter(link => link.getAttribute('aria-current') === 'location')
    .map(link => link.textContent.trim());

/** The sections of the page, in the document before the table of contents starts to watch them. */
function addSections(): void {
  ['one', 'two', 'three'].forEach(id => {
    const element = document.createElement('section');

    element.id = id;
    document.body.append(element);
  });
}

async function mount(
  beforeRender?: () => void,
  path = '/en/styleguide/basics?x=1',
): Promise<{
  fixture: ComponentFixture<Host>;
  root: HTMLElement;
}> {
  await TestBed.inject(Router).navigateByUrl(path);
  const fixture = TestBed.createComponent(Host);
  const root = fixture.nativeElement as HTMLElement;

  document.body.append(root);
  beforeRender?.();
  fixture.detectChanges();

  return { fixture, root };
}

async function render(): ReturnType<typeof mount> {
  const result = await mount();
  await result.fixture.whenStable();
  return result;
}

async function press(fixture: ComponentFixture<Host>, action: () => void): Promise<void> {
  action();
  fixture.detectChanges();
  await fixture.whenStable();
}

let restore: () => void;

beforeEach(() => {
  restore = FakeIntersectionObserver.install();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'en/styleguide/old-basics', redirectTo: '/en/styleguide/basics#two' },
        { path: '**', children: [] },
      ]),
      provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
    ],
  });
});

afterEach(() => {
  restore();
  document.documentElement.style.removeProperty('overflow');
  document.body.replaceChildren();
});

describe('StyleguideToc', () => {
  it('has a bar with a closed button that controls the list, a navigation landmark', async () => {
    const { root } = await render();

    expect(button(root).getAttribute('aria-expanded')).toBe('false');
    expect(button(root).getAttribute('aria-controls')).toBe('styleguide-toc-panel');
    expect(button(root).closest('.bar')).not.toBeNull();
    expect(isOpen(root)).toBe(false);
    expect(panel(root).tagName).toBe('NAV');
    expect(panel(root).getAttribute('aria-label')).toBe('styleguide.toc.label');
  });

  it('opens and closes with the button and locks the scroll of the page while open', async () => {
    const { fixture, root } = await render();

    await press(fixture, () => button(root).click());

    expect(button(root).getAttribute('aria-expanded')).toBe('true');
    expect(isOpen(root)).toBe(true);
    expect(document.documentElement.style.overflow).toBe('hidden');

    await press(fixture, () => button(root).click());

    expect(button(root).getAttribute('aria-expanded')).toBe('false');
    expect(isOpen(root)).toBe(false);
    expect(document.documentElement.style.overflow).toBe('');
  });

  it('lists every page, the component groups below Components, and the sections of the current page only', async () => {
    const { root } = await render();

    expect(pageLinks(root).map(link => link.getAttribute('href'))).toEqual([
      '/en/styleguide',
      '/en/styleguide/basics',
      '/en/styleguide/components',
      '/en/styleguide/components/actions',
    ]);
    expect(
      pageLinks(root)
        .filter(link => link.getAttribute('aria-current') === 'page')
        .map(link => link.textContent.trim()),
    ).toEqual(['styleguide.pages.basics.title']);
    expect(find(root, '.groups a.page').getAttribute('href')).toBe(
      '/en/styleguide/components/actions',
    );
    expect(links(root).map(link => link.textContent.trim())).toEqual([
      'title.one',
      'title.two',
      'title.three',
    ]);
  });

  it('keeps the path of the page and the query in every link, with the fragment', async () => {
    const { root } = await render();

    expect(links(root).map(link => link.getAttribute('href'))).toEqual([
      '/en/styleguide/basics?x=1#one',
      '/en/styleguide/basics?x=1#two',
      '/en/styleguide/basics?x=1#three',
    ]);
  });

  it('closes on Escape and returns the focus to the button', async () => {
    const { fixture, root } = await render();

    await press(fixture, () => button(root).click());
    links(root)[1]?.focus();
    await press(fixture, () =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    );

    expect(isOpen(root)).toBe(false);
    expect(document.activeElement).toBe(button(root));
  });

  it('ignores Escape while the list is closed, so the sidebar keeps the focus where it is', async () => {
    const { fixture, root } = await render();

    links(root)[1]?.focus();
    await press(fixture, () =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    );

    expect(document.activeElement).toBe(links(root)[1]);
  });

  it('closes when a section is chosen, marks it and returns the focus to the button', async () => {
    const { fixture, root } = await render();

    await press(fixture, () => button(root).click());
    await press(fixture, () => {
      const link = links(root)[2];

      link?.addEventListener('click', event => event.preventDefault());
      link?.click();
    });
    // the button takes the focus after the browser's jump to the fragment
    await new Promise(resolve => setTimeout(resolve));

    expect(isOpen(root)).toBe(false);
    expect(document.activeElement).toBe(button(root));
    expect(current(root)).toEqual(['title.three']);
  });

  it('marks a section chosen in the sidebar without touching the focus', async () => {
    const { fixture, root } = await render();
    const link = links(root)[1];

    link?.addEventListener('click', event => event.preventDefault());
    link?.focus();
    await press(fixture, () => link?.click());
    await new Promise(resolve => setTimeout(resolve));

    expect(current(root)).toEqual(['title.two']);
    expect(document.activeElement).toBe(link);
  });

  it('closes on a click outside and when the focus leaves', async () => {
    const { fixture, root } = await render();
    const outside = find<HTMLButtonElement>(document.body, '#outside');

    await press(fixture, () => button(root).click());
    await press(fixture, () => outside.click());

    expect(isOpen(root)).toBe(false);

    await press(fixture, () => button(root).click());
    links(root)[0]?.focus();
    await press(fixture, () => outside.focus());

    expect(isOpen(root)).toBe(false);
  });

  it('marks the section that the scroll spy reports as current', async () => {
    addSections();
    const { fixture, root } = await render();

    const [bandObserver] = FakeIntersectionObserver.created;

    expect(FakeIntersectionObserver.created).toHaveLength(2);
    bandObserver?.report({ two: true });
    fixture.detectChanges();

    expect(current(root)).toEqual(['title.two']);
  });

  it('scrolls the list so that the current entry stays in view', async () => {
    addSections();
    const { fixture, root } = await render();
    const list = panel(root);

    list.getBoundingClientRect = () => ({ top: 100, bottom: 300 }) as DOMRect;
    links(root).forEach((link, index) => {
      link.getBoundingClientRect = () =>
        ({ top: 100 + index * 150, bottom: 130 + index * 150 }) as DOMRect;
    });
    FakeIntersectionObserver.created[0]?.report({ three: true });
    fixture.detectChanges();
    await fixture.whenStable();

    // the third entry ends at 430, 130 px below the list: the list scrolls by that and the padding
    expect(list.scrollTop).toBe(138);
  });

  it('recenters the unchanged current section when widening from phone to sidebar', async () => {
    let change: ((event: MediaQueryListEvent) => void) | undefined;
    const remove = jest.fn();
    const original = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () =>
        ({
          matches: false,
          addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
            change = listener;
          },
          removeEventListener: remove,
        }) as unknown as MediaQueryList,
    });
    addSections();
    const { fixture, root } = await render();
    const list = panel(root);
    list.getBoundingClientRect = () => ({ top: 100, bottom: 300 }) as DOMRect;
    links(root).forEach((link, index) => {
      link.getBoundingClientRect = () =>
        ({ top: 100 + index * 150, bottom: 130 + index * 150 }) as DOMRect;
    });
    FakeIntersectionObserver.created[0]?.report({ three: true });
    fixture.detectChanges();
    await fixture.whenStable();
    list.scrollTop = 0;
    await press(fixture, () => change?.({ matches: true } as MediaQueryListEvent));
    expect(current(root)).toEqual(['title.three']);
    expect(list.scrollTop).toBe(138);
    fixture.destroy();
    expect(remove).toHaveBeenCalledWith('change', change);
    if (original) Object.defineProperty(window, 'matchMedia', original);
    else Reflect.deleteProperty(window, 'matchMedia');
  });

  it.each(['/en/styleguide/basics#two', '/en/styleguide/old-basics'])(
    'waits for hydration before scrolling to the fragment when opening %s',
    async path => {
      addSections();
      const scroll = jest.spyOn(TestBed.inject(ViewportScroller), 'scrollToAnchor');
      let finishHydration: (() => void) | undefined;

      try {
        const { fixture } = await mount(() => {
          const url = TestBed.inject(Router).url;
          expect(url).toBe('/en/styleguide/basics#two');
          // TestBed's router uses a mock location. Mirror the final address into the browser location the TOC reads.
          history.replaceState(null, '', url);
          finishHydration = TestBed.inject(PendingTasks).add();
        }, path);
        expect(fixture.isStable()).toBe(false);
        expect(scroll).not.toHaveBeenCalled();
        finishHydration?.();
        finishHydration = undefined;
        await fixture.whenStable();
        expect(scroll).toHaveBeenCalledTimes(1);
        expect(scroll).toHaveBeenCalledWith('two');
      } finally {
        finishHydration?.();
        history.replaceState(null, '', '/');
      }
    },
  );

  it('closes the panel when a page is chosen, also the current one, and gives the scroll back', async () => {
    const { fixture, root } = await render();

    await press(fixture, () => button(root).click());
    expect(document.documentElement.style.overflow).toBe('hidden');

    await press(fixture, () => {
      const link = pageLinks(root)[1];

      link?.addEventListener('click', event => event.preventDefault());
      link?.click();
    });

    expect(isOpen(root)).toBe(false);
    expect(document.documentElement.style.overflow).toBe('');
  });
});
