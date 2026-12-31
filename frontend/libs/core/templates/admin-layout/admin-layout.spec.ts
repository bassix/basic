import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { polyfillDialog } from '../../testing/dialog';
import { find, frame } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { ADMIN_SIDEBAR_KEY, AdminLayout, type AdminNavHome } from './admin-layout';

@Component({ template: '' })
class Empty {}

/** A home without entries: a link to its page. */
function direct(id: string, label: string, href: string, icon: AdminNavHome['icon']): AdminNavHome {
  return { id, label, icon, slot: 'work', links: [], link: { label, href } };
}

@Component({
  imports: [AdminLayout],
  template: `
    <bx-admin-layout [navigation]="links" [breadcrumbs]="crumbs" heading="Detail" [accountId]="account()">
      <span brand>Brand</span>
      <button actions type="button">Account</button>
      <p id="page">Page</p>
    </bx-admin-layout>
  `,
})
class Host {
  public readonly account = signal('one');
  protected readonly links: AdminNavHome[] = [
    direct('dashboard', 'Dashboard', '/', 'dashboard'),
    {
      ...direct('contact', 'Contact requests', '/contact-requests', 'badge'),
      link: {
        label: 'Contact requests',
        href: '/contact-requests',
        query: { status: 'new' },
        current: true,
      },
    },
    {
      id: 'content',
      label: 'Content',
      icon: 'menu',
      slot: 'work',
      links: [
        { label: 'Content', href: '/content' },
        { label: 'Structure', href: '/content/structure' },
      ],
    },
    { ...direct('users', 'Users', '/users', 'group'), slot: 'foot' },
  ];
  protected readonly crumbs = [
    { label: 'Dashboard', href: '/' },
    { label: 'Contact requests', href: '/contact-requests' },
    { label: 'Detail' },
  ];
}

@Component({
  imports: [AdminLayout],
  template: `<bx-admin-layout [navigation]="links()" [breadcrumbs]="[]" heading="Content" />`,
})
class RemovableHost {
  public readonly links = signal<AdminNavHome[]>([
    {
      id: 'content',
      label: 'Content',
      icon: 'menu',
      slot: 'work',
      links: [
        { label: 'Content', href: '/content' },
        { label: 'Structure', href: '/content/structure' },
      ],
    },
    direct('users', 'Users', '/users', 'group'),
  ]);
}

@Component({
  imports: [AdminLayout],
  template: `<bx-admin-layout [navigation]="links" [breadcrumbs]="[]" heading="Structure" />`,
})
class CurrentHost {
  protected readonly links: AdminNavHome[] = [
    {
      id: 'content',
      label: 'Content',
      icon: 'menu',
      slot: 'work',
      active: true,
      links: [
        { label: 'Content', href: '/content' },
        { label: 'Structure', href: '/content/structure', current: true },
      ],
    },
  ];
}

@Component({
  imports: [AdminLayout],
  template: `
    <bx-admin-layout embedded accountId="one" [navigation]="links" [breadcrumbs]="crumbs" heading="Pages">
      <p id="page">Page</p>
    </bx-admin-layout>
  `,
})
class EmbeddedHost {
  protected readonly links: AdminNavHome[] = [direct('pages', 'Pages', '/', 'dashboard')];
  protected readonly crumbs = [{ label: 'Pages' }];
}

@Component({
  imports: [AdminLayout],
  template: `<bx-admin-layout [navigation]="[]" [breadcrumbs]="[]" heading="Form" mode="form" />`,
})
class FormHost {}

@Component({
  imports: [AdminLayout],
  template: `
    <ng-template #tools><button class="tool">Invite</button></ng-template>
    <bx-admin-layout [navigation]="links" [breadcrumbs]="[]" heading="Tools" [pageActions]="tools" meta="Today" [status]="{tone:'success',label:'Live'}" [listPage]="list()"  />
  `,
})
class ToolsHost {
  public readonly list = signal(true);
  protected readonly links: AdminNavHome[] = [direct('dashboard', 'Dashboard', '/', 'dashboard')];
}

@Component({
  imports: [AdminLayout],
  template: `
    <bx-admin-layout [embedded]="embedded" [navigation]="items" [breadcrumbs]="[]" heading="Pages" />
  `,
})
class SectionHost {
  public embedded = false;
  protected items = SectionHost.homes(false);

  /** The frame marks the home and the entry of the active page; a test says whether it is the settings. */
  public set active(on: boolean) {
    this.items = SectionHost.homes(on);
  }

  private static homes(active: boolean): AdminNavHome[] {
    return [
      direct('dashboard', 'Dashboard', '/', 'dashboard'),
      {
        id: 'settings',
        label: 'Settings',
        icon: 'settings',
        slot: 'foot',
        ...(active ? { active } : {}),
        links: [
          { label: 'Identity', href: '/settings/identity', ...(active ? { current: true } : {}) },
        ],
      },
    ];
  }
}

async function render<T = Host>(
  url = '/contact-requests/7',
  host: new () => T = Host as new () => T,
): Promise<ComponentFixture<T>> {
  TestBed.configureTestingModule({
    providers: [provideCoreTexts(), provideRouter([{ path: '**', component: Empty }])],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(host);

  await TestBed.inject(Router).navigateByUrl(url);
  await settle(fixture);

  return fixture;
}

beforeAll(() => polyfillDialog());
afterEach(() => localStorage.clear());

describe('AdminLayout', () => {
  // This guards the source only. The rendered breakpoints are measured in e2e/native/layout-admin.spec.ts.
  it('switches from a touch toolbar to parent links at lg and one heading row at xl', () => {
    const styles = readFileSync(join(__dirname, 'admin-layout-header.scss'), 'utf8').replace(
      /\s+/g,
      ' ',
    );
    const [base, wide] = styles.split('@media (width >= theme(--breakpoint-lg))');
    const rail = wide?.split('@container')[0];
    const desktop = styles
      .split('@media (width >= theme(--breakpoint-xl))')[1]
      ?.split('@container')[0];
    expect(base).toMatch(/\.menu \{ @apply inline-flex size-11/);
    expect(base).toMatch(/\.header-row \{ @apply flex min-h-admin-app-bar/);
    expect(base).toMatch(/\.phone-title \{ @apply min-w-0 flex-1 truncate/);
    expect(base).toMatch(/\.page-actions \{ @apply flex min-w-0 flex-wrap/);
    expect(base).toMatch(/\.breadcrumbs \{ @apply hidden/);
    expect(base).toMatch(/\.page-header \{ @apply [^;]*flex-col/);
    expect(rail).toContain('.phone-title { @apply hidden');
    expect(rail).toContain('.menu { @apply hidden');
    expect(rail).toContain('.breadcrumbs { @apply block');
    expect(desktop).toContain('.page-header { @apply flex-row');
    expect(styles).toContain(
      '@media (width < theme(--breakpoint-lg)) { :host:not(.embedded) .list-heading { @apply sr-only',
    );
  });

  it('has the landmarks header, navigation and main, with the heading and the breadcrumb of the page', async () => {
    const root = (await render()).nativeElement as HTMLElement;

    expect(find(root, '.sidebar nav').getAttribute('aria-label')).toBe('Navigation');
    expect(find(root, 'header bx-breadcrumbs nav').getAttribute('aria-label')).toBe('Breadcrumb');
    expect(find(root, 'header .actions button').textContent).toBe('Account');
    expect(find(root, 'main#main h1').textContent).toBe('Detail');
    expect(find(root, 'main #page').textContent).toBe('Page');
    expect(find(root, 'header [aria-current="page"]').textContent).toBe('Detail');
  });

  it('measures its header immediately, observes wrapping and disconnects without affecting embedded layouts', async () => {
    const original = globalThis.ResizeObserver;
    const callbacks: ResizeObserverCallback[] = [];
    const observer: ResizeObserver = {
      observe: jest.fn(),
      unobserve: jest.fn(),
      disconnect: jest.fn(),
    };
    globalThis.ResizeObserver = jest.fn(callback => {
      callbacks.push(callback);
      return observer;
    });
    let height = 57;
    const bounds = jest
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(() => ({ height }) as DOMRect);
    const property = '--bx-layout-header-height';
    const rootValue = document.documentElement.style.getPropertyValue(property);
    const style = document.documentElement.style;
    const font = style.fontSize;
    style.fontSize = '20px';
    try {
      const fixture = await render();
      const root = fixture.nativeElement as HTMLElement;
      const layout = find(root, '.layout');
      expect(layout.style.getPropertyValue(property)).toBe('57px');
      expect(observer.observe).toHaveBeenCalledWith(find(root, '.header'), { box: 'border-box' });

      expect(layout.classList.contains('admin-large-text')).toBe(false);
      style.fontSize = '32px';
      height = 89;
      for (const callback of callbacks) callback([], observer);
      expect(layout.style.getPropertyValue(property)).toBe('89px');
      // Set within the callback, the mark would resize the observed header again: a loop (issue 3086).
      expect(layout.classList.contains('admin-large-text')).toBe(false);
      await frame();
      expect(layout.classList.contains('admin-large-text')).toBe(true);
      style.fontSize = '16px';
      for (const callback of callbacks) callback([], observer);
      await frame();
      expect(layout.classList.contains('admin-large-text')).toBe(false);
      const embeddedFixture = TestBed.createComponent(EmbeddedHost);
      await settle(embeddedFixture);
      const embedded = embeddedFixture.nativeElement as HTMLElement;
      expect(find(embedded, '.layout').style.getPropertyValue(property)).toBe('');
      expect(globalThis.ResizeObserver).toHaveBeenCalledTimes(1);
      expect(document.documentElement.style.getPropertyValue(property)).toBe(rootValue);

      fixture.destroy();
      expect(observer.disconnect).toHaveBeenCalledTimes(1);
      expect(layout.style.getPropertyValue(property)).toBe('');
      expect(find(embedded, '.layout').style.getPropertyValue(property)).toBe('');
    } finally {
      style.fontSize = font;
      bounds.mockRestore();
      globalThis.ResizeObserver = original;
    }
  });

  it('leaves the header token alone when observers are unavailable', async () => {
    const original = globalThis.ResizeObserver;
    Reflect.deleteProperty(globalThis, 'ResizeObserver');
    try {
      const root = (await render()).nativeElement as HTMLElement;
      expect(find(root, '.layout').style.getPropertyValue('--bx-layout-header-height')).toBe('');
    } finally {
      globalThis.ResizeObserver = original;
    }
  });

  it('uses embedded width and root text size for rail labels, without viewport listeners or header writes', async () => {
    const original = globalThis.ResizeObserver;
    let resized: ResizeObserverCallback = () => undefined;
    const observer: ResizeObserver = {
      observe: jest.fn(),
      unobserve: jest.fn(),
      disconnect: jest.fn(),
    };
    globalThis.ResizeObserver = jest.fn(callback => {
      resized = callback;
      return observer;
    });
    let width = 585.625;
    const bounds = jest
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(() => ({ width }) as DOMRect);
    const originalMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    const media = jest.fn();
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: media });
    const style = document.documentElement.style;
    const xl = style.getPropertyValue('--bx-breakpoint-xl');
    const font = style.fontSize;
    const header = style.getPropertyValue('--bx-layout-header-height');
    style.setProperty('--bx-breakpoint-xl', '80rem');
    style.fontSize = '16px';
    try {
      const fixture = await render('/', EmbeddedHost);
      const root = fixture.nativeElement as HTMLElement;
      const layout = find(root, '.layout');
      const nav = find(root, '.sidebar bx-admin-nav');
      expect(find(root, 'bx-admin-layout').classList.contains('embedded')).toBe(true);
      expect(observer.observe).toHaveBeenCalledWith(layout, { box: 'border-box' });
      expect(observer.observe).toHaveBeenCalledTimes(1);
      expect(media).not.toHaveBeenCalled();
      expect(nav.hasAttribute('data-rail')).toBe(true);

      width = 1280;
      resized([], observer);
      await settle(fixture);
      expect(nav.hasAttribute('data-rail')).toBe(false);

      // Enlarged root text moves the same available width back below the token breakpoint.
      style.fontSize = '32px';
      resized([], observer);
      await settle(fixture);
      expect(nav.hasAttribute('data-rail')).toBe(true);
      expect(layout.style.getPropertyValue('--bx-layout-header-height')).toBe('');
      expect(style.getPropertyValue('--bx-layout-header-height')).toBe(header);

      fixture.destroy();
      expect(observer.disconnect).toHaveBeenCalledTimes(1);
      expect(layout.style.getPropertyValue('--bx-layout-header-height')).toBe('');
    } finally {
      style.setProperty('--bx-breakpoint-xl', xl);
      style.fontSize = font;
      if (originalMedia) Object.defineProperty(window, 'matchMedia', originalMedia);
      else Reflect.deleteProperty(window, 'matchMedia');
      bounds.mockRestore();
      globalThis.ResizeObserver = original;
    }
  });

  it('keeps standalone rail state on the viewport query and removes its listener on destruction', async () => {
    const query = {
      matches: false,
      addEventListener: jest.fn<void, [string, () => void]>(),
      removeEventListener: jest.fn(),
    };
    const originalMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    const media = jest.fn(() => query as unknown as MediaQueryList);
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: media });
    const style = document.documentElement.style;
    const xl = style.getPropertyValue('--bx-breakpoint-xl');
    style.setProperty('--bx-breakpoint-xl', '80rem');
    try {
      const fixture = await render();
      const root = fixture.nativeElement as HTMLElement;
      const nav = find(root, '.sidebar bx-admin-nav');
      expect(media).toHaveBeenCalledWith('(width < 80rem)');
      expect(nav.hasAttribute('data-rail')).toBe(false);
      const update = query.addEventListener.mock.calls[0]?.[1];
      expect(update).toEqual(expect.any(Function));
      query.matches = true;
      update?.();
      await settle(fixture);
      expect(nav.hasAttribute('data-rail')).toBe(true);
      fixture.destroy();
      expect(query.removeEventListener).toHaveBeenCalledWith('change', update);
    } finally {
      style.setProperty('--bx-breakpoint-xl', xl);
      if (originalMedia) Object.defineProperty(window, 'matchMedia', originalMedia);
      else Reflect.deleteProperty(window, 'matchMedia');
    }
  });

  it('sets the width of the page by the mode the page declares, and assumes none (issue 560)', async () => {
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;

    expect(find(root, '.page').hasAttribute('data-mode')).toBe(false);

    fixture.destroy();
    TestBed.resetTestingModule();
    const form = (await render('/', FormHost)).nativeElement as HTMLElement;

    expect(find(form, '.page').getAttribute('data-mode')).toBe('form');
  });

  it('marks the area of the page as current, the start page only on its own address', async () => {
    const root = (await render()).nativeElement as HTMLElement;
    const current = Array.from(root.querySelectorAll('.sidebar a[aria-current="page"]'));

    expect(current.map(link => link.textContent?.trim())).toEqual(['Contact requests']);
  });

  it('keeps the query of a direct home', async () => {
    const root = (await render()).nativeElement as HTMLElement;
    expect(find(root, '.sidebar a[aria-current]').getAttribute('href')).toBe(
      '/contact-requests?status=new',
    );
  });

  it('restores only the current account preference on a live switch', async () => {
    const fixture = await render();
    const toggle = find(fixture.nativeElement as HTMLElement, '.sidebar-toggle');
    toggle.click();
    await settle(fixture);
    fixture.componentInstance.account.set('two');
    await settle(fixture);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fixture.componentInstance.account.set('one');
    await settle(fixture);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps the heading handoff when pagination normalizes before native close', async () => {
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;
    const menu = find(root, 'header button.menu');
    menu.focus();
    menu.click();
    await settle(fixture);
    const dialog = find(root, 'dialog');
    jest
      .spyOn(dialog as HTMLDialogElement, 'close')
      .mockImplementation(() => dialog.removeAttribute('open'));
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/users');
    await settle(fixture);
    await router.navigateByUrl('/users?page=1');
    await settle(fixture);
    dialog.dispatchEvent(new Event('close'));
    expect(document.activeElement).toBe(find(root, 'main h1'));
  });

  it('retires the old key on reading the account preference before any toggle', async () => {
    localStorage.setItem(ADMIN_SIDEBAR_KEY, 'collapsed');
    localStorage.setItem(ADMIN_SIDEBAR_KEY + ':one', 'collapsed');
    const fixture = await render();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('.layout[data-collapsed]'),
    ).not.toBeNull();
    expect(localStorage.getItem(ADMIN_SIDEBAR_KEY)).toBeNull();
  });

  it('collapses the sidebar with a named toggle, keeps the labels as names and remembers the state', async () => {
    const fixture = await render();
    localStorage.setItem(ADMIN_SIDEBAR_KEY, 'collapsed');
    const root = fixture.nativeElement as HTMLElement;
    const toggle = find(root, '.sidebar button.sidebar-toggle');

    expect(toggle.getAttribute('aria-label')).toBe('Sidebar');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    toggle.click();
    await settle(fixture);

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(find(root, '.layout').hasAttribute('data-collapsed')).toBe(true);
    expect(find(root, '.sidebar a .label').textContent).toBe('Dashboard');
    expect(localStorage.getItem(ADMIN_SIDEBAR_KEY + ':one')).toBe('collapsed');
    expect(localStorage.getItem(ADMIN_SIDEBAR_KEY)).toBeNull();

    fixture.destroy();
    TestBed.resetTestingModule();
    const again = (await render()).nativeElement as HTMLElement;

    expect(find(again, '.sidebar button.sidebar-toggle').getAttribute('aria-expanded')).toBe(
      'false',
    );
  });

  it('opens a flyout with the entries of a home on the rail and gives the focus back on Escape', async () => {
    const fixture = await render('/content');
    const root = fixture.nativeElement as HTMLElement;

    find(root, '.sidebar button.sidebar-toggle').click();
    await settle(fixture);
    const home = find<HTMLButtonElement>(root, '.sidebar button.home-head');

    expect(home.getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector('.sidebar .entries')).toBeNull();

    home.click();
    await settle(fixture);
    const flyout = find(document.body, '.flyout');

    expect(home.getAttribute('aria-expanded')).toBe('true');
    expect(Array.from(flyout.querySelectorAll('a')).map(link => link.textContent?.trim())).toEqual([
      'Content',
      'Structure',
    ]);

    flyout.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle(fixture);

    expect(document.body.querySelector('.flyout')).toBeNull();
    expect(document.activeElement).toBe(home);
    expect(home.getAttribute('aria-expanded')).toBe('false');
  });

  describe('flyout of the rail by keyboard', () => {
    /** The rail with the home "Content" focused, as a keyboard user arrives: its name is showing. */
    async function onRail(
      host: new () => unknown = Host,
      url = '/content',
    ): Promise<{
      fixture: ComponentFixture<unknown>;
      root: HTMLElement;
      home: HTMLButtonElement;
    }> {
      const fixture = await render(url, host);
      const root = fixture.nativeElement as HTMLElement;

      find(root, '.sidebar button.sidebar-toggle').click();
      await settle(fixture);

      return { fixture, root, home: find<HTMLButtonElement>(root, '.sidebar button.home-head') };
    }

    const tab = (target: Element, shiftKey = false): KeyboardEvent => {
      const event = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey,
        bubbles: true,
        cancelable: true,
      });

      target.dispatchEvent(event);

      return event;
    };

    it('moves the focus to the first entry when the home that shows its name is activated', async () => {
      const { fixture, home } = await onRail();

      home.focus();
      await settle(fixture);
      expect(document.body.querySelector('.tip')).not.toBeNull();
      expect(document.body.querySelector('.flyout')).toBeNull();

      home.click();
      await settle(fixture);

      const first = find(document.body, '.flyout a');

      expect(document.activeElement).toBe(first);
      expect(home.getAttribute('aria-expanded')).toBe('true');
    });

    it('marks the home of the current page on the rail for sight and for assistive technology', async () => {
      const { fixture, root, home } = await onRail(CurrentHost, '/content/structure');

      expect(home.closest('.home')?.hasAttribute('data-active')).toBe(true);
      expect(home.getAttribute('aria-current')).toBe('true');

      find(root, '.sidebar button.sidebar-toggle').click();
      await settle(fixture);

      expect(home.getAttribute('aria-current')).toBeNull();
    });

    it('closes on Tab past the last entry with the focus on the home, so Tab goes on in the rail', async () => {
      const { fixture, home } = await onRail();

      home.focus();
      home.click();
      await settle(fixture);
      const links = Array.from(document.body.querySelectorAll<HTMLElement>('.flyout a'));
      const last = links[links.length - 1] ?? home;

      last.focus();
      expect(last).not.toBe(home);
      expect(tab(last).defaultPrevented).toBe(false);
      await settle(fixture);

      expect(document.body.querySelector('.flyout')).toBeNull();
      expect(document.activeElement).toBe(home);
    });

    it('hands the focus to the button of the drawer when the flyout closes because the sidebar is hidden', async () => {
      const { fixture, root, home } = await onRail();

      home.click();
      await settle(fixture);
      expect(document.activeElement).toBe(find(document.body, '.flyout a'));

      const menu = find<HTMLButtonElement>(root, 'header button.menu');
      const visible = jest
        .spyOn(menu, 'getClientRects')
        .mockReturnValue([{}] as unknown as DOMRectList);

      window.dispatchEvent(new Event('resize'));
      await settle(fixture);
      visible.mockRestore();
      expect(document.body.querySelector('.flyout')).toBeNull();
      expect(document.activeElement).toBe(menu);
    });

    it('gives the focus a new place when the home of the open flyout leaves the navigation', async () => {
      const { fixture, home } = await onRail(RemovableHost);

      home.click();
      await settle(fixture);
      expect(document.activeElement).toBe(find(document.body, '.flyout a'));

      (fixture.componentInstance as RemovableHost).links.set([
        direct('users', 'Users', '/users', 'group'),
      ]);
      await settle(fixture);

      expect(document.body.querySelector('.flyout')).toBeNull();
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toBe(
        (fixture.nativeElement as HTMLElement).querySelector('main h1'),
      );
    });

    it('returns to the home on Shift+Tab from the first entry', async () => {
      const { fixture, home } = await onRail();

      home.click();
      await settle(fixture);
      const first = find(document.body, '.flyout a');

      first.focus();
      expect(tab(first, true).defaultPrevented).toBe(true);
      await settle(fixture);

      expect(document.body.querySelector('.flyout')).toBeNull();
      expect(document.activeElement).toBe(home);
    });

    it('closes when the rail turns into the full sidebar', async () => {
      const { fixture, root, home } = await onRail(CurrentHost, '/content/structure');

      home.click();
      await settle(fixture);
      expect(document.body.querySelector('.flyout')).not.toBeNull();

      find(root, '.sidebar button.sidebar-toggle').click();
      await settle(fixture);

      expect(document.body.querySelector('.flyout')).toBeNull();
    });

    it('hands the focus back to the home when the link of the page shown is chosen', async () => {
      const { fixture, home } = await onRail(CurrentHost, '/content/structure');

      home.click();
      await settle(fixture);
      const current = find(document.body, '.flyout a[aria-current="page"]');

      current.click();
      await settle(fixture);

      expect(document.body.querySelector('.flyout')).toBeNull();
      expect(document.activeElement).toBe(home);
    });

    it('keeps the name while the pointer is on it and hides it a moment after the pointer left', async () => {
      const { fixture, home } = await onRail();
      const wait = (): Promise<void> => new Promise(done => setTimeout(done, 350));

      home.dispatchEvent(new MouseEvent('mouseenter'));
      await settle(fixture);
      const tip = find(document.body, '.tip');

      home.dispatchEvent(new MouseEvent('mouseleave'));
      tip.dispatchEvent(new MouseEvent('mouseenter'));
      await wait();
      await settle(fixture);
      expect(document.body.querySelector('.tip')).not.toBeNull();

      tip.dispatchEvent(new MouseEvent('mouseleave'));
      await wait();
      await settle(fixture);
      expect(document.body.querySelector('.tip')).toBeNull();
    });
  });

  it('lists the entries of an open home in the sidebar and the drawer and closes the drawer on a choice', async () => {
    const fixture = await render('/content/structure');
    const root = fixture.nativeElement as HTMLElement;

    find<HTMLButtonElement>(root, '.sidebar button.home-head').click();
    await settle(fixture);
    const entries = find(root, '.sidebar .entries');

    expect(Array.from(entries.querySelectorAll('a')).map(link => link.textContent?.trim())).toEqual(
      ['Content', 'Structure'],
    );
    expect(root.querySelector('.sidebar .group')).toBeNull();

    find(root, 'header button.menu').click();
    await settle(fixture);
    // the home stays open in the drawer: both show the one remembered state
    find(root, 'dialog .entries a[href="/content"]').click();
    await settle(fixture);

    expect(TestBed.inject(Router).url).toBe('/content');
    expect(find(root, 'dialog').hasAttribute('open')).toBe(false);
  });

  it('puts the heading and content in the shared page column', async () => {
    const root = (await render()).nativeElement as HTMLElement;

    expect(
      find(root, 'main > .column > .content > .page-header > .page-title > h1').textContent,
    ).toBe('Detail');
  });

  it('opens the drawer and focuses the new page heading after closing it for a navigation', async () => {
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;
    const menu = find(root, 'header button.menu');

    expect(menu.getAttribute('aria-label')).toBe('Open navigation');
    expect(menu.getAttribute('aria-haspopup')).toBe('dialog');

    menu.click();
    await settle(fixture);
    const dialog = find(root, 'dialog');

    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.querySelector('nav')?.getAttribute('aria-label')).toBe('Navigation');

    find(dialog, 'nav a').click();
    await settle(fixture);

    expect(dialog.hasAttribute('open')).toBe(false);
    expect(document.activeElement).toBe(root.querySelector('main h1'));
  });

  it('closes the open drawer when the width returns to the sidebar and moves the focus to the heading', async () => {
    const fixture = await render('/contact/requests');
    const root = fixture.nativeElement as HTMLElement;
    const dialog = find(root, 'dialog');

    find(root, 'header button.menu').click();
    await settle(fixture);
    expect(dialog.hasAttribute('open')).toBe(true);

    // the sidebar is hidden below lg: the drawer stays open on a resize
    window.dispatchEvent(new Event('resize'));
    await settle(fixture);
    expect(dialog.hasAttribute('open')).toBe(true);

    // the sidebar is shown again (it has a box): the drawer closes
    const shown = jest
      .spyOn(find(root, '.sidebar'), 'getClientRects')
      .mockReturnValue([{}] as unknown as DOMRectList);

    window.dispatchEvent(new Event('resize'));
    await settle(fixture);
    shown.mockRestore();
    expect(dialog.hasAttribute('open')).toBe(false);
  });

  it('closes the drawer when the page already shown is chosen, which the router skips (issue 335)', async () => {
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;

    find(root, 'header button.menu').click();
    await settle(fixture);
    const dialog = find(root, 'dialog');

    expect(find(dialog, 'nav a[aria-current="page"]').textContent?.trim()).toBe('Contact requests');

    find(dialog, 'nav a[aria-current="page"]').click();
    await settle(fixture);

    expect(dialog.hasAttribute('open')).toBe(false);
  });

  it('keeps list titles accessible and displays record headings with status, meta and actions', async () => {
    const fixture = await render('/', ToolsHost);
    const root = fixture.nativeElement as HTMLElement;
    expect(find(root, 'header .phone-title').textContent).toBe('Tools');
    expect(find(root, 'main h1').classList.contains('list-heading')).toBe(true);
    expect(find(root, '.page-header bx-badge').textContent).toContain('Live');
    expect(find(root, '.page-header .meta').textContent).toBe('Today');
    expect(find(root, '.page-header .page-actions .tool').textContent).toBe('Invite');
    fixture.componentInstance.list.set(false);
    await settle(fixture);
    expect(find(root, 'main h1').classList.contains('list-heading')).toBe(false);
    find(root, 'header button.menu').click();
    await settle(fixture);
    expect(
      root.querySelector('dialog .tool, dialog .drawer-utilities, header .utilities'),
    ).toBeNull();
  });

  it('embedded in another page adds no main, skip link or h1 and neither reads nor writes the stored state', async () => {
    localStorage.setItem(ADMIN_SIDEBAR_KEY, 'collapsed');
    localStorage.setItem(ADMIN_SIDEBAR_KEY + ':one', 'collapsed');
    const fixture = await render('/', EmbeddedHost);
    const root = fixture.nativeElement as HTMLElement;

    expect(localStorage.getItem(ADMIN_SIDEBAR_KEY)).toBe('collapsed');
    expect(root.querySelector('main, bx-skip-link, h1')).toBeNull();
    expect(find(root, '.layout[data-embedded] .main h4').textContent).toBe('Pages');
    expect(find(root, '.main #page').textContent).toBe('Page');
    expect(root.querySelector('.layout[data-collapsed]')).toBeNull();

    find(root, '.sidebar button.sidebar-toggle').click();
    await settle(fixture);
    localStorage.removeItem(ADMIN_SIDEBAR_KEY + ':one');
    find(root, '.sidebar button.sidebar-toggle').click();
    await settle(fixture);

    expect(find(root, '.layout').hasAttribute('data-collapsed')).toBe(false);
    expect(localStorage.getItem(ADMIN_SIDEBAR_KEY + ':one')).toBeNull();
  });

  describe('homes (issue 2070)', () => {
    async function renderSettings(active: boolean, embedded = false) {
      TestBed.configureTestingModule({
        providers: [provideCoreTexts(), provideRouter([{ path: '**', component: Empty }])],
      });
      await useLanguage();
      const fixture = TestBed.createComponent(SectionHost);

      fixture.componentInstance.active = active;
      fixture.componentInstance.embedded = embedded;
      await settle(fixture);

      return fixture.nativeElement as HTMLElement;
    }

    it('keeps a home closed until its page is active', async () => {
      const root = await renderSettings(false);

      expect(root.querySelectorAll('.sidebar .entries')).toHaveLength(0);
      expect(find(root, '.sidebar button.home-head').getAttribute('aria-expanded')).toBe('false');
    });

    it('opens the home of the active page and marks its entry', async () => {
      const root = await renderSettings(true);

      expect(find(root, '.sidebar button.home-head').getAttribute('aria-expanded')).toBe('true');
      expect(find(root, '.sidebar .entries a[aria-current="page"]').textContent).toContain(
        'Identity',
      );
    });

    it('shows every home open in an embedded example', async () => {
      const root = await renderSettings(false, true);

      expect(root.querySelectorAll('.sidebar .entries a')).toHaveLength(1);
    });
  });
});
