import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { find } from '../../testing/dom';

import { HOVER_CLOSE_DELAY, HOVER_OPEN_DELAY, Navigation, type NavigationItem } from './navigation';

const ITEMS: readonly NavigationItem[] = [
  { label: 'Home', href: '/en', current: true },
  {
    label: 'Services',
    href: '/en/services',
    children: [
      { label: 'Consulting', href: '/en/services/consulting' },
      { label: 'Training', href: '/en/services/training' },
    ],
  },
  {
    label: 'Handbook',
    href: '/en/handbook',
    children: [{ label: 'Start', href: '/en/handbook/start', current: true }],
  },
  { label: 'Contact', href: '/en/contact', fragment: 'form' },
];

async function render(
  orientation: 'top' | 'side' = 'top',
  items: readonly NavigationItem[] = ITEMS,
  preserveQuery = false,
): Promise<{ fixture: ComponentFixture<Navigation>; root: HTMLElement }> {
  TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', children: [] }])] });
  const fixture = TestBed.createComponent(Navigation);

  fixture.componentRef.setInput('label', 'Main');
  fixture.componentRef.setInput('items', items);
  fixture.componentRef.setInput('orientation', orientation);
  fixture.componentRef.setInput('preserveQuery', preserveQuery);
  fixture.detectChanges();
  await fixture.whenStable();
  document.body.append(fixture.nativeElement as HTMLElement);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

const toggles = (root: HTMLElement): HTMLButtonElement[] =>
  Array.from(root.querySelectorAll<HTMLButtonElement>('button.toggle'));

async function click(fixture: ComponentFixture<Navigation>, element: HTMLElement): Promise<void> {
  element.click();
  await fixture.whenStable();
  fixture.detectChanges();
}

async function escape(fixture: ComponentFixture<Navigation>, element: HTMLElement): Promise<void> {
  element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await fixture.whenStable();
  fixture.detectChanges();
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('Navigation', () => {
  it('is a navigation landmark with a name that holds a plain list of links, not a menu', async () => {
    const { root } = await render();

    expect(find(root, 'nav').getAttribute('aria-label')).toBe('Main');
    expect(root.querySelector('[role="menu"], [role="menuitem"]')).toBeNull();
    expect(Array.from(root.querySelectorAll('a')).map(link => link.getAttribute('href'))).toEqual([
      '/en',
      '/en/services/consulting',
      '/en/services/training',
      '/en/handbook/start',
      '/en/contact#form',
    ]);
  });

  it('marks the current page with aria-current and no other link', async () => {
    const { root } = await render();
    const current = Array.from(root.querySelectorAll('[aria-current]'));

    expect(current.map(link => link.textContent.trim())).toEqual(['Home', 'Start']);
    expect(current.every(link => link.getAttribute('aria-current') === 'page')).toBe(true);
  });

  it('shows an item with children as a button that controls its list and starts collapsed', async () => {
    const { root } = await render();
    const [services] = toggles(root);
    const list = find(root, `#${services?.getAttribute('aria-controls')}`);

    expect(services?.type).toBe('button');
    expect(services?.getAttribute('aria-expanded')).toBe('false');
    expect(list.hidden).toBe(true);
    expect(list.tagName).toBe('UL');
  });

  it('opens and closes the submenu with the button and keeps only one open', async () => {
    const { fixture, root } = await render();
    const [services, handbook] = toggles(root);

    await click(fixture, services as HTMLElement);

    expect(services?.getAttribute('aria-expanded')).toBe('true');
    expect(find(root, `#${services?.getAttribute('aria-controls')}`).hidden).toBe(false);

    await click(fixture, handbook as HTMLElement);

    expect(services?.getAttribute('aria-expanded')).toBe('false');
    expect(handbook?.getAttribute('aria-expanded')).toBe('true');

    await click(fixture, handbook as HTMLElement);

    expect(handbook?.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes the open submenu with Escape and puts focus back on its button', async () => {
    const { fixture, root } = await render();
    const [services] = toggles(root);

    await click(fixture, services as HTMLElement);
    find<HTMLAnchorElement>(root, `#${services?.getAttribute('aria-controls')} a`).focus();
    await escape(fixture, document.activeElement as HTMLElement);

    expect(services?.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(services);
  });

  it('ignores Escape when no submenu is open', async () => {
    const { fixture, root } = await render();
    const link = find<HTMLAnchorElement>(root, 'a');

    link.focus();
    await escape(fixture, link);

    expect(document.activeElement).toBe(link);
  });

  it('closes a submenu of the top navigation when a click lands outside', async () => {
    const { fixture, root } = await render();
    const [services] = toggles(root);

    await click(fixture, services as HTMLElement);
    await click(fixture, document.body);

    expect(services?.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes it when focus moves to another element outside, but not when focus only moves inside', async () => {
    const { fixture, root } = await render();
    const [services] = toggles(root);
    const outside = document.createElement('button');

    document.body.append(outside);
    await click(fixture, services as HTMLElement);
    const inner = find<HTMLAnchorElement>(root, `#${services?.getAttribute('aria-controls')} a`);

    services?.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: inner }));
    fixture.detectChanges();

    expect(services?.getAttribute('aria-expanded')).toBe('true');

    inner.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outside }));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(services?.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps a submenu open after a click outside in the side placement and opens the one with the current page', async () => {
    const { fixture, root } = await render('side');
    const [services, handbook] = toggles(root);

    expect(root.getAttribute('data-orientation')).toBe('side');
    expect(services?.getAttribute('aria-expanded')).toBe('false');
    expect(handbook?.getAttribute('aria-expanded')).toBe('true');

    await click(fixture, document.body);

    expect(handbook?.getAttribute('aria-expanded')).toBe('true');
  });

  it('highlights the button of a submenu that holds the current page', async () => {
    const { root } = await render();
    const [services, handbook] = toggles(root);

    expect(services?.hasAttribute('data-current')).toBe(false);
    expect(handbook?.hasAttribute('data-current')).toBe(true);
  });

  it('hides the chevron from screen readers', async () => {
    const { root } = await render();

    expect(toggles(root)[0]?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('Navigation preserveQuery', () => {
  const here: readonly NavigationItem[] = [{ label: 'Here', href: '/en/page', fragment: 'a' }];

  async function hrefAt(preserve: boolean): Promise<string | null> {
    const { fixture, root } = await render('top', here, preserve);

    await TestBed.inject(Router).navigateByUrl('/en/page?x=1');
    fixture.detectChanges();

    return find(root, 'a').getAttribute('href');
  }

  it('drops the query string of the current URL by default', async () => {
    expect(await hrefAt(false)).toBe('/en/page#a');
  });

  it('keeps the query string of the current URL on request', async () => {
    expect(await hrefAt(true)).toBe('/en/page?x=1#a');
  });
});

describe('nested operator navigation', () => {
  it('retains parent links and exposes each level through a separate disclosure with Escape focus return', async () => {
    const { fixture, root } = await render('side', [
      {
        label: 'News',
        href: '/de/blog',
        linkParent: true,
        children: [
          {
            label: 'Topic',
            href: '/de/blog/category/topic',
            linkParent: true,
            children: [{ label: 'Child', href: '/de/blog/category/topic/child', current: true }],
          },
        ],
      },
    ]);
    const [parent, child] = toggles(root);
    expect(Array.from(root.querySelectorAll('a')).map(a => a.getAttribute('href'))).toEqual([
      '/de/blog',
      '/de/blog/category/topic',
      '/de/blog/category/topic/child',
    ]);
    expect(parent?.getAttribute('aria-expanded')).toBe('true');
    expect(child?.getAttribute('aria-expanded')).toBe('true');
    find<HTMLAnchorElement>(root, 'a[aria-current]').focus();
    await escape(fixture, document.activeElement as HTMLElement);
    expect(child?.getAttribute('aria-expanded')).toBe('false');
    expect(parent?.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(child);
  });
  it('uses a native external anchor with a safe new-tab relationship', async () => {
    const { root } = await render('top', [
      {
        label: 'Elsewhere',
        href: 'https://example.org/?q=1#section',
        external: true,
        newTab: true,
      },
    ]);
    const link = find<HTMLAnchorElement>(root, 'a');
    expect(link.getAttribute('href')).toBe('https://example.org/?q=1#section');
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
    expect(link.hasAttribute('aria-current')).toBe(false);
  });

  describe('priority+ overflow', () => {
    const widths = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    const client = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth');

    afterEach(() => {
      if (widths) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', widths);
      if (client) Object.defineProperty(Element.prototype, 'clientWidth', client);
    });

    async function renderRow(
      available: number,
    ): Promise<{ fixture: ComponentFixture<Navigation>; root: HTMLElement }> {
      // every box is 100 px wide; the row offers `available` px
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
        configurable: true,
        value: 100,
      });
      Object.defineProperty(Element.prototype, 'clientWidth', {
        configurable: true,
        value: available,
      });
      TestBed.configureTestingModule({
        providers: [provideRouter([{ path: '**', children: [] }])],
      });
      const fixture = TestBed.createComponent(Navigation);

      fixture.componentRef.setInput('label', 'Main');
      fixture.componentRef.setInput('items', ITEMS);
      fixture.componentRef.setInput('overflow', true);
      fixture.componentRef.setInput('moreLabel', 'More');
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      document.body.append(fixture.nativeElement as HTMLElement);

      return { fixture, root: fixture.nativeElement as HTMLElement };
    }

    const moved = (root: HTMLElement): string[] =>
      Array.from(root.querySelectorAll('.items > li.overflowed:not(.more)')).map(
        li => li.textContent?.trim().split(/\s+/)[0] ?? '',
      );

    it('keeps every item and an idle More button when the row fits', async () => {
      const { root } = await renderRow(500);

      expect(moved(root)).toEqual([]);
      expect(find(root, '.more').classList.contains('overflowed')).toBe(true);
    });

    it.each([
      [500, 0, 'every entry fits'],
      [250, 0, 'some entries fit beside More'],
      [100, 0, 'only More fits'],
      [78, 22, 'More is wider than the room'],
    ])('reports with %i px of room a shortage of %i px: %s', async (available, missing) => {
      const { fixture } = await renderRow(available);
      const reported: number[] = [];

      fixture.componentInstance.shortage.subscribe(px => reported.push(px));
      fixture.componentRef.setInput('items', [...ITEMS]);
      await fixture.whenStable();

      expect(reported).toEqual([missing]);
    });

    it('reports a displayed row without any room, and says nothing about a row that is not displayed', async () => {
      const { fixture } = await renderRow(0);
      const reported: number[] = [];

      fixture.componentInstance.shortage.subscribe(px => reported.push(px));
      fixture.componentRef.setInput('items', [...ITEMS]);
      await fixture.whenStable();
      expect(reported).toEqual([]);

      (fixture.nativeElement as HTMLElement).getClientRects = (): DOMRectList =>
        [new DOMRect(0, 0, 0, 40)] as unknown as DOMRectList;
      fixture.componentRef.setInput('items', [...ITEMS]);
      await fixture.whenStable();
      expect(reported.at(-1)).toBe(100);
    });

    it('measures the parent row when measureRow is set, so a shrunken host does not collapse entries', async () => {
      const { fixture, root } = await renderRow(250);

      // the host is as wide as its entries (about 250 px), the row around it offers 800 px
      Object.defineProperty(fixture.nativeElement, 'clientWidth', {
        configurable: true,
        value: 250,
      });
      Object.defineProperty(root.parentElement, 'clientWidth', { configurable: true, value: 800 });
      fixture.componentRef.setInput('measureRow', true);
      fixture.componentRef.setInput('items', [...ITEMS]);
      await fixture.whenStable();
      fixture.detectChanges();

      expect(moved(root)).toEqual([]);
    });

    it('moves the trailing items behind a More button that lists them once', async () => {
      const { fixture, root } = await renderRow(250);
      const more = find<HTMLButtonElement>(root, '.more > .parent button');

      expect(moved(root)).toEqual(['Services', 'Handbook', 'Contact']);
      expect(more.getAttribute('aria-expanded')).toBe('false');
      await click(fixture, more);
      expect(more.getAttribute('aria-expanded')).toBe('true');
      expect(
        Array.from(root.querySelectorAll('.more-menu > li')).map(
          li => li.textContent?.trim().split(/\s+/)[0],
        ),
      ).toEqual(['Services', 'Handbook', 'Contact']);
      // Escape closes the More menu and gives focus back to its button
      more.focus();
      await escape(fixture, more);
      expect(more.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(more);
    });
  });
});

describe('hover submenus', () => {
  const pointer = (element: Element, type: string, pointerType = 'mouse'): void => {
    const event = new MouseEvent(type, { bubbles: false });

    Object.defineProperty(event, 'pointerType', { value: pointerType });
    element.dispatchEvent(event);
  };
  const stubHover = (hover: boolean): void => {
    window.matchMedia = ((query: string) => ({
      matches: hover && query === '(hover: hover)',
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  };
  const wait = async (fixture: ComponentFixture<Navigation>, ms: number): Promise<void> => {
    jest.advanceTimersByTime(ms);
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const item = (root: HTMLElement, index: number): HTMLElement =>
    find(root, `nav > ul > li:nth-child(${index + 1})`);

  beforeEach(() => {
    jest.useFakeTimers();
    stubHover(true);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('opens after the intent delay, not before', async () => {
    const { fixture, root } = await render();
    const [services] = toggles(root);

    pointer(item(root, 1), 'pointerenter');
    await wait(fixture, HOVER_OPEN_DELAY - 10);
    expect(services?.getAttribute('aria-expanded')).toBe('false');
    await wait(fixture, 20);
    expect(services?.getAttribute('aria-expanded')).toBe('true');
  });

  it('closes a hover-opened submenu with Escape even when the focus is on the page', async () => {
    const { fixture, root } = await render();
    const [services] = toggles(root);

    pointer(item(root, 1), 'pointerenter');
    await wait(fixture, HOVER_OPEN_DELAY + 1);
    expect(services?.getAttribute('aria-expanded')).toBe('true');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait(fixture, 0);

    expect(services?.getAttribute('aria-expanded')).toBe('false');
  });

  it('does not open when the pointer passes through quickly', async () => {
    const { fixture, root } = await render();
    const [services] = toggles(root);

    pointer(item(root, 1), 'pointerenter');
    await wait(fixture, 50);
    pointer(item(root, 1), 'pointerleave');
    await wait(fixture, 1000);
    expect(services?.getAttribute('aria-expanded')).toBe('false');
  });

  it('stays open while the pointer crosses the gap and closes a moment after it left', async () => {
    const { fixture, root } = await render();
    const [services] = toggles(root);

    pointer(item(root, 1), 'pointerenter');
    await wait(fixture, HOVER_OPEN_DELAY + 1);
    pointer(item(root, 1), 'pointerleave');
    await wait(fixture, HOVER_CLOSE_DELAY - 50);
    pointer(item(root, 1), 'pointerenter');
    await wait(fixture, 1000);
    expect(services?.getAttribute('aria-expanded')).toBe('true');
    pointer(item(root, 1), 'pointerleave');
    await wait(fixture, HOVER_CLOSE_DELAY + 1);
    expect(services?.getAttribute('aria-expanded')).toBe('false');
  });

  it('switches to the next submenu at once', async () => {
    const { fixture, root } = await render();
    const [services, handbook] = toggles(root);

    pointer(item(root, 1), 'pointerenter');
    await wait(fixture, HOVER_OPEN_DELAY + 1);
    pointer(item(root, 1), 'pointerleave');
    pointer(item(root, 2), 'pointerenter');
    await wait(fixture, 1);
    expect(services?.getAttribute('aria-expanded')).toBe('false');
    expect(handbook?.getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps a submenu pinned by a click open when the pointer leaves', async () => {
    const { fixture, root } = await render();
    const [services] = toggles(root);

    (services as HTMLElement).click();
    fixture.detectChanges();
    pointer(item(root, 1), 'pointerenter');
    pointer(item(root, 1), 'pointerleave');
    await wait(fixture, 1000);
    expect(services?.getAttribute('aria-expanded')).toBe('true');
  });

  it('pins a hover-opened submenu on a click instead of closing it', async () => {
    const { fixture, root } = await render();
    const [services] = toggles(root);

    pointer(item(root, 1), 'pointerenter');
    await wait(fixture, HOVER_OPEN_DELAY + 1);
    (services as HTMLElement).click();
    fixture.detectChanges();
    expect(services?.getAttribute('aria-expanded')).toBe('true');
    pointer(item(root, 1), 'pointerleave');
    await wait(fixture, 1000);
    expect(services?.getAttribute('aria-expanded')).toBe('true');
    (services as HTMLElement).click();
    fixture.detectChanges();
    expect(services?.getAttribute('aria-expanded')).toBe('false');
  });

  it('ignores touch pointers, devices that cannot hover and the side list', async () => {
    const { fixture, root } = await render();
    const [services] = toggles(root);

    pointer(item(root, 1), 'pointerenter', 'touch');
    await wait(fixture, 1000);
    expect(services?.getAttribute('aria-expanded')).toBe('false');
    stubHover(false);
    pointer(item(root, 1), 'pointerenter');
    await wait(fixture, 1000);
    expect(services?.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps a linked parent a link with a separate chevron that hover opens', async () => {
    const { fixture, root } = await render('top', [
      {
        label: 'Blog',
        href: '/en/blog',
        linkParent: true,
        children: [{ label: 'News', href: '/en/blog/news' }],
      },
      { label: 'Team', href: '', group: true, children: [{ label: 'Jo', href: '/en/team/jo' }] },
    ]);
    const [blog, team] = toggles(root);

    expect(find<HTMLAnchorElement>(root, 'a').getAttribute('href')).toBe('/en/blog');
    expect(blog?.getAttribute('aria-label')).toBe('Open submenu');
    expect(team?.textContent).toContain('Team');
    expect(team?.getAttribute('aria-label')).toBeNull();
    pointer(item(root, 0), 'pointerenter');
    await wait(fixture, HOVER_OPEN_DELAY + 1);
    expect(blog?.getAttribute('aria-expanded')).toBe('true');
  });
});
