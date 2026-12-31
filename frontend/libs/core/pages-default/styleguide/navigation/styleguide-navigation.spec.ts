import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component, Injectable } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import {
  type Translation,
  type TranslocoLoader,
  TranslocoService,
  provideTransloco,
  provideTranslocoScope,
} from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { find } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { StyleguideMenu } from '../menu/styleguide-menu';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideNavigation } from './styleguide-navigation';

/** The sections of the part, and the menu button that moved to the Overlays page (same examples). */
const NAVIGATION_SECTIONS = [
  'navigation',
  'navigation-menu',
  'navigation-breadcrumbs',
  'navigation-pagination',
  'navigation-tabs',
  'navigation-accordion',
  'navigation-language',
  'navigation-header-menus',
  'navigation-skip',
].map(anchor => ({ anchor }));

// the texts of the components (core.json) come from the app's loader at run time
@Injectable()
class CoreTexts implements TranslocoLoader {
  public getTranslation(): Promise<Translation> {
    return import('@basic/i18n/en/core.json').then(module => module.default as Translation);
  }
}

@Component({
  imports: [StyleguideMenu, StyleguideNavigation],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-navigation /><bx-styleguide-menu />',
})
class Host {}

async function render(
  url = '/en/styleguide',
): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement }> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: ':lang/styleguide', component: Host }]),
      provideTransloco({
        config: { availableLangs: ['en'], defaultLang: 'en' },
        loader: CoreTexts,
      }),
    ],
  });
  const fixture = TestBed.createComponent(Host);

  await TestBed.inject(Router).navigateByUrl(url);
  await fixture.whenStable();
  fixture.detectChanges();
  document.body.append(fixture.nativeElement as HTMLElement);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('StyleguideNavigation', () => {
  it('demonstrates optional pill tabs with zero and nonzero counts beside the default tabs', async () => {
    const { root } = await render();
    expect(root.querySelector('#navigation-tabs bx-tabs')?.getAttribute('data-variant')).toBeNull();
    const pill = find(root, '[data-testid="tabs-pill"] bx-tabs');
    expect(pill.getAttribute('data-variant')).toBe('pill');
    expect(Array.from(pill.querySelectorAll('.badge'), badge => badge.textContent?.trim())).toEqual(
      ['0', '12', '3'],
    );
  });
  it('gives every section a heading, a "When to use" line, an example, collapsible code and a keyboard list', async () => {
    const { root } = await render();

    for (const { anchor } of NAVIGATION_SECTIONS) {
      const section = root.querySelector(`bx-styleguide-section > section#${anchor}`);

      expect({ anchor, found: section !== null }).toEqual({ anchor, found: true });
      expect(section?.querySelector('h2')?.textContent?.trim().length).toBeGreaterThan(3);
      expect(section?.querySelector('.when')?.textContent?.trim().length).toBeGreaterThan(20);
      expect(section?.querySelector('.example')?.children.length).toBeGreaterThan(0);
      expect({ anchor, code: section?.querySelector('details pre code') !== null }).toEqual({
        anchor,
        code: true,
      });
      expect(section?.querySelector('bx-styleguide-notes h3')?.textContent).toContain(
        'Keyboard and screen reader',
      );
      expect(section?.querySelectorAll('bx-styleguide-notes li').length).toBeGreaterThanOrEqual(3);
    }
  });

  it('shows no missing translation: no text of the part is a raw key', async () => {
    const { root } = await render();

    expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
    expect(root.textContent).not.toMatch(/\b(pagination|toast|dialog|nav)\.[a-z]+\b/);
  });

  it('gives every landmark of the part its own name, so no two navigations are announced alike', async () => {
    const { root } = await render();
    const names = Array.from(root.querySelectorAll('nav')).map(nav =>
      nav.getAttribute('aria-label'),
    );

    expect(names.length).toBeGreaterThanOrEqual(13);
    expect(names.every(name => name !== null && name.length > 0)).toBe(true);
    expect(new Set(names).size).toBe(names.length);
  });

  it('shows the top navigation with a collapsed submenu and the side navigation with the open one', async () => {
    const { root } = await render();
    const top = find(root, '#navigation .tall bx-navigation');
    const side = find(root, '#navigation .narrow bx-navigation');

    expect(top.querySelector('button.toggle')?.getAttribute('aria-expanded')).toBe('false');
    expect(side.querySelector('button.toggle')?.getAttribute('aria-expanded')).toBe('true');
    expect(top.querySelector('a[aria-current="page"]')?.textContent?.trim()).toBe('Home');
  });

  it('points the demo links at the style guide itself, in the active language', async () => {
    const { root } = await render();
    const hrefs = Array.from(root.querySelectorAll('#navigation .tall a')).map(link =>
      link.getAttribute('href'),
    );

    expect(hrefs).toHaveLength(7);
    expect(hrefs.every(href => href?.startsWith('/en/styleguide/components/navigation#'))).toBe(
      true,
    );
  });

  it('keeps the query string on the demo links of the navigation and the breadcrumbs', async () => {
    const { root } = await render('/en/styleguide?x=1');
    const hrefs = Array.from(
      root.querySelectorAll(
        '#navigation .tall a, #navigation .narrow a, #navigation-breadcrumbs a',
      ),
    ).map(link => link.getAttribute('href'));

    expect(hrefs.length).toBeGreaterThan(8);
    expect(hrefs.every(href => href?.startsWith('/en/styleguide/components/navigation?x=1'))).toBe(
      true,
    );
    expect(hrefs).toContain('/en/styleguide/components/navigation?x=1#navigation-breadcrumbs');
  });

  it('shows the states hover and focus next to the normal one for the link-like components', async () => {
    const { root } = await render();

    for (const id of [
      'states-navigation',
      'states-menu',
      'states-breadcrumbs',
      'states-tabs',
      'states-accordion',
    ]) {
      const cells = Array.from(
        root.querySelectorAll(`[data-testid="${id}"] .cell > :nth-child(2)`),
      );

      expect({
        id,
        states: cells.slice(0, 3).map(cell => cell.getAttribute('data-state')),
      }).toEqual({
        id,
        states: [null, 'hover', 'focus'],
      });
    }

    expect(
      root
        .querySelector('[data-testid="states-menu"] .open bx-menu button.trigger')
        ?.getAttribute('aria-expanded'),
    ).toBe('true');
    expect(root.querySelectorAll('[data-testid="states-accordion"] details[open]')).toHaveLength(1);
  });

  it('shows pagination at the first, a middle and the last page, and in the hover and focus state', async () => {
    const { root } = await render();
    const examples = Array.from(
      root.querySelectorAll('[data-testid="states-pagination"] bx-pagination'),
    );

    expect(
      examples.map(example => example.querySelector('[aria-current="page"]')?.textContent?.trim()),
    ).toEqual(['1', '6', '12', '3', '3']);
    expect(examples[0]?.querySelector('li:first-child a')?.getAttribute('aria-disabled')).toBe(
      'true',
    );
    expect(examples[2]?.querySelector('li:last-child a')?.getAttribute('aria-disabled')).toBe(
      'true',
    );
    expect(examples.map(example => example.getAttribute('data-state'))).toEqual([
      null,
      null,
      null,
      'hover',
      'focus',
    ]);
  });

  it('shows the exclusive accordion group with the first item open', async () => {
    const { root } = await render();
    const items = Array.from(root.querySelectorAll('[data-testid="accordion-group"] details'));

    expect(items.map(item => item.getAttribute('name'))).toEqual([
      'styleguide-faq',
      'styleguide-faq',
      'styleguide-faq',
    ]);
    expect(items.map(item => (item as HTMLDetailsElement).open)).toEqual([true, false, false]);
  });

  it('switches the tab panel by click', async () => {
    const { fixture, root } = await render();
    const tabs = Array.from(
      root.querySelectorAll('#navigation-tabs .part:first-child [role="tab"]'),
    );

    (tabs[1] as HTMLElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    const panels = Array.from(
      root.querySelectorAll<HTMLElement>('#navigation-tabs .part:first-child [role="tabpanel"]'),
    );

    expect(panels.map(panel => panel.classList.contains('inactive'))).toEqual([true, false, true]);
    expect(panels[1]?.textContent).toContain('Parcels up to 30 kg');
  });

  it('reports the action chosen in the menu', async () => {
    const { fixture, root } = await render();
    const result = find(root, '[data-testid="menu-result"]');

    expect(result.textContent).toContain('No action chosen yet.');

    find<HTMLButtonElement>(root, '#navigation-menu .row button.trigger').click();
    await fixture.whenStable();
    fixture.detectChanges();
    root.querySelectorAll<HTMLButtonElement>('#navigation-menu .row [role="menuitem"]')[2]?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(result.textContent).toContain('Last action: Archive');
  });

  it('lists where each language link of the switcher goes from this page', async () => {
    const { root } = await render();
    const rows = Array.from(root.querySelectorAll('[data-testid="language-targets"] tbody tr'));

    expect(rows.map(row => row.querySelector('th')?.textContent?.trim())).toEqual([
      'English',
      'Deutsch',
      'Polski',
      'Français',
      'Español',
      'Nederlands',
      'Italiano',
    ]);
    expect(rows.map(row => row.querySelector('code')?.textContent?.trim())).toEqual([
      '/en/styleguide',
      '/de/styleguide',
      '/pl/styleguide',
      '/fr/styleguide',
      '/es/styleguide',
      '/nl/styleguide',
      '/it/styleguide',
    ]);
  });

  it('shows the skip link in the flow of the page with the forced state', async () => {
    const { root } = await render();

    expect(find(root, '#navigation-skip bx-skip-link').getAttribute('data-state')).toBe('shown');
    expect(find(root, '#navigation-skip a.skip-link').getAttribute('href')).toBe(
      '/en/styleguide#main',
    );
  });
});

const PAGINATION_KEYS = [
  'pagination.pageSize',
  'pagination.range',
  'pagination.pageStatus',
  ...['sized', 'oneItem', 'empty', 'loading', 'error', 'local', 'independent'].map(
    key => `styleguide.navigation.pagination.${key}`,
  ),
  ...['sizing', 'local'].map(key => `styleguide.navigation.notes.pagination.${key}`),
];

describe('sized pagination reference', () => {
  it.each(SUPPORTED_LOCALES)(
    'resolves all approved %s core keys with the styleguide scope loaded',
    async locale => {
      TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
      await useLanguage(locale);
      const texts = TestBed.inject(TranslocoService);
      const path = `styleguide/${locale}`;
      await firstValueFrom(
        texts.load(path, {
          inlineLoader: { [path]: () => import(`../../../i18n/${locale}/styleguide.json`) },
        }),
      );
      const catalogue: unknown = JSON.parse(
        readFileSync(join(__dirname, '../../../i18n', locale, 'core.json'), 'utf8'),
      );
      for (const key of PAGINATION_KEYS) {
        const expected = key
          .split('.')
          .reduce<unknown>(
            (value, part) => (value as Record<string, unknown> | undefined)?.[part],
            catalogue,
          );
        expect(typeof expected).toBe('string');
        expect(String(expected).length).toBeGreaterThan(0);
        expect(
          texts.translate(key, { from: '1', to: '20', total: '21', page: '1', pages: '2' }),
        ).not.toBe(key);
        if (!key.startsWith('pagination.')) expect(texts.translate(key)).toBe(expected);
      }
    },
  );

  it('shows narrow and column-width specimens and state examples, with independent interactive lists', async () => {
    const { fixture, root } = await render('/en/styleguide?filter=kept#navigation-pagination');
    const examples = Array.from(root.querySelectorAll('[data-example]'));
    expect(examples.map(example => example.getAttribute('data-example'))).toEqual([
      'narrow',
      'sized',
      'empty',
      'oneItem',
      'loading',
      'error',
      'local',
      'fixed',
      'independent',
    ]);
    for (const [index, example] of examples.entries()) {
      const narrow = index === 0;
      expect(example.getAttribute('data-width')).toBe(narrow ? '360' : 'column');
      expect(find(example as HTMLElement, '.state').textContent.trim()).toBe(
        narrow ? '360 px' : 'Column width',
      );
      expect(example.classList.contains(narrow ? 'pagination-narrow' : 'pagination-column')).toBe(
        true,
      );
    }
    const navigator = find(root, '[data-testid="navigator-pagination"]');
    expect(find(navigator, '.footer').classList.contains('stacked')).toBe(true);
    expect(find(navigator, '.footer').classList.contains('compact')).toBe(true);
    expect(Array.from(navigator.querySelectorAll('option'), option => option.value)).toEqual([
      '20',
      '24',
      '48',
      '96',
    ]);
    find<HTMLButtonElement>(navigator, 'li:last-child button').click();
    await fixture.whenStable();
    expect(find(navigator, '.range').textContent.trim()).toBe('21–40 of 101');
    expect(TestBed.inject(Router).url).toBe('/en/styleguide?filter=kept#navigation-pagination');
    expect(root.querySelectorAll('[data-testid="auto-row-menus"] .list.auto')).toHaveLength(3);
    const disabled = find(root, '[data-testid="auto-row-menus"] [role="menuitem"]:disabled');
    const reason = disabled.getAttribute('aria-describedby') ?? '';
    expect(disabled.closest('bx-menu-entries')?.getAttribute('role')).toBe('menu');
    expect(find(root, '#' + reason).textContent.trim()).toBe('The home page cannot be deleted.');
    const local = find(root, '[data-example="local"]');
    const fixed = find(root, '[data-example="fixed"]');
    expect(fixed.querySelector('.page-size, select')).toBeNull();
    expect(find(fixed, '.range').textContent.trim()).toBe('1–25 of 101');
    find<HTMLButtonElement>(fixed, 'li:last-child button').click();
    await fixture.whenStable();
    expect(find(fixed, '.range').textContent.trim()).toBe('26–50 of 101');
    expect(TestBed.inject(Router).url).toBe('/en/styleguide?filter=kept#navigation-pagination');
    const other = find(root, '[data-example="independent"]');
    find<HTMLButtonElement>(local, 'li:last-child button').click();
    await fixture.whenStable();
    expect(find(local, '[role="status"]').textContent.trim()).toBe('21–40 of 101');
    const select = find<HTMLSelectElement>(local, 'select');
    select.value = '50';
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(find(local, '[role="status"]').textContent.trim()).toBe('1–50 of 101');
    expect(find(other, '[role="status"]').textContent.trim()).toBe('1–20 of 21');
    const independent = other.querySelectorAll('bx-pagination');
    expect(independent).toHaveLength(2);
    find<HTMLButtonElement>(independent[0] as HTMLElement, 'li:last-child button').click();
    await fixture.whenStable();
    expect(
      Array.from(other.querySelectorAll('[role="status"]')).map(status =>
        status.textContent.trim(),
      ),
    ).toEqual(['21–21 of 21', '1–20 of 21']);
    expect(TestBed.inject(Router).url).toBe('/en/styleguide?filter=kept#navigation-pagination');
    const routed = find(root, '[data-example="sized"]');
    find<HTMLAnchorElement>(routed, 'li:last-child a').click();
    await fixture.whenStable();
    expect(find(routed, '[role="status"]').textContent.trim()).toBe('21–40 of 201');
    const routedSize = find<HTMLSelectElement>(routed, 'select');
    routedSize.value = '100';
    routedSize.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(find(routed, '[role="status"]').textContent.trim()).toBe('1–100 of 201');
    expect(TestBed.inject(Router).url).toBe(
      '/en/styleguide?filter=kept&demoPage=1&demoSize=100#navigation-pagination',
    );
    for (const state of ['loading', 'error']) {
      const example = find(root, `[data-example="${state}"]`);
      expect(example.querySelector('.range, .page-status, .fallback, nav')).toBeNull();
      expect(find(example, '.footer').children).toHaveLength(1);
      expect(find<HTMLSelectElement>(example, 'select').disabled).toBe(true);
    }
  });
});
