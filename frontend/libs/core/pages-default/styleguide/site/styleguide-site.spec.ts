import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';

import { find, frame } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideSite } from './styleguide-site';

/** The sections this part renders. */
const SITE_SECTIONS = [
  { anchor: 'site-header' },
  { anchor: 'site-footer' },
  { anchor: 'site-contact-card' },
  { anchor: 'site-header-phone' },
  { anchor: 'site-footer-options' },
  { anchor: 'site-header-compact-phone' },
] as const;

@Component({
  imports: [StyleguideSite],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-site /><bx-styleguide-site optionExamples />',
})
class Host {}

async function render(
  url?: string,
): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement }> {
  TestBed.configureTestingModule({
    providers: [provideCoreTexts(), provideRouter([{ path: ':lang/styleguide', component: Host }])],
  });
  await useLanguage();

  if (url !== undefined) {
    await TestBed.inject(Router).navigateByUrl(url);
  }

  const fixture = TestBed.createComponent(Host);
  const update = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    await frame();
    fixture.detectChanges();
  };

  await update();
  await update();

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

// Each test renders a full style guide page (all variants of the section); that takes about 0.5 s on an idle machine and
// exceeded the default 5 s under parallel CI load (#461). A per-file limit, not a global raise (docs/ci.md).
jest.setTimeout(20_000);

describe('StyleguideSite', () => {
  it('names the fixed task frame and demonstrates the signed-in account using synthetic data', async () => {
    const { root } = await render();
    const task = find(root, '[data-testid="header-focused-task-pages"] bx-public-header');
    expect(task.getAttribute('data-nav')).toBe('none');
    expect(task.querySelector('bx-account-entry, nav')).toBeNull();
    expect(task.querySelector('bx-language-menu')).not.toBeNull();
    const account = find(root, '[data-testid="header-signed-in-account"]');
    expect(find(account, 'bx-avatar').textContent).toContain('AL');
    expect(account.textContent).toContain('Ada Lovelace');
    expect(
      Array.from(account.querySelectorAll('a[role="menuitem"]'), link => link.getAttribute('href')),
    ).toEqual([
      '/en/account/profile',
      '/en/account/security',
      '/en/account/privacy',
      '/admin/profile?lang=en',
      '/admin/?lang=en',
      '/en/styleguide',
    ]);
  });
  it('has a section each for the header, the footer and the contact card', async () => {
    const { root } = await render();

    for (const { anchor } of SITE_SECTIONS) {
      const item = find(root, `bx-styleguide-section > section#${anchor}`);

      expect(item.getAttribute('data-visual')).toBe(anchor);
      expect(item.querySelector('details pre code')).not.toBeNull();
    }
  });

  it('scopes compact single, two-row, focused and muted headers without changing the default examples', async () => {
    const { root } = await render();
    const previews = Array.from(root.querySelectorAll('#site-header-phone bx-public-header'));
    expect(previews.map(header => header.getAttribute('data-phone-height'))).toEqual([
      'compact',
      'compact',
      'compact',
      'compact',
    ]);
    expect(previews.map(header => header.getAttribute('data-layout'))).toEqual([
      'single',
      'two-row',
      'single',
      'two-row',
    ]);
    expect(previews.map(header => header.querySelector('.menu-button') !== null)).toEqual([
      true,
      true,
      false,
      true,
    ]);
    expect(previews.map(header => header.getAttribute('data-row-band'))).toEqual([
      null,
      null,
      null,
      'muted',
    ]);
    expect(find(root, '[data-testid="compact-header-3"] .claim').textContent.trim()).toBe('Home');
    expect(
      Array.from(
        root.querySelectorAll('#site-header bx-public-header:not([data-task-pages])'),
        header => header.getAttribute('data-phone-height'),
      ),
    ).toEqual(['default', 'default', 'default']);
    expect(
      Array.from(root.querySelectorAll('#site-header-compact-phone bx-public-header'), header => [
        header.getAttribute('data-bar'),
        header.getAttribute('data-phone-height'),
        header.querySelector('.cta') !== null,
      ]),
    ).toEqual([
      ['desktop', 'compact', true],
      ['phone', 'compact', true],
      ['menu', 'compact', true],
    ]);
  });

  it('shows a fixed year and an invented operator, whatever the clock and the API say', async () => {
    const { root } = await render();

    expect(find(root, '.copyright').textContent).toContain('2026');
    expect(find(root, '#site-contact-card address .name').textContent).toContain(
      'Example Operator',
    );
    expect(root.querySelectorAll('bx-operator-block address')).toHaveLength(5);
  });

  it('scopes the configured footer examples and preserves the default example beside them', async () => {
    const { root } = await render();
    const defaults = find(root, '#site-footer bx-public-footer');
    expect(defaults.getAttribute('data-footer-surface')).toBe('default');
    expect(defaults.hasAttribute('data-surface')).toBe(false);
    expect(find(defaults, '.main').hasAttribute('data-surface')).toBe(false);
    expect(defaults.querySelector('.brand-row')).toBeNull();
    expect(defaults.querySelector('.settings bx-language-switch')).not.toBeNull();
    for (const surface of ['surface', 'band-dark']) {
      const example = find(root, `[data-testid="footer-options-${surface}"] bx-public-footer`);
      expect(example.getAttribute('data-footer-surface')).toBe(surface);
      expect(example.hasAttribute('data-surface')).toBe(false);
      expect(find(example, '.main').getAttribute('data-surface')).toBe(
        surface === 'band-dark' ? 'band-dark' : null,
      );
      expect(find(example, '.bar-band').getAttribute('data-surface')).toBe(
        surface === 'surface' ? 'band-dark' : null,
      );
      expect(example.classList).toContain('compact-bar');
      expect(find(example, 'bx-operator-block').getAttribute('data-count')).toBe('4');
      expect(example.querySelectorAll('bx-language-switch')).toHaveLength(1);
      expect(example.querySelector('.brand-row bx-language-switch')).not.toBeNull();
      expect(example.querySelectorAll('dt bx-icon')).toHaveLength(4);
    }
  });

  it('adds the brand row example with muted links beside the two footer examples', async () => {
    const { root } = await render();
    const example = find(root, '[data-testid="footer-options-brand-row"] bx-public-footer');
    expect(example.getAttribute('data-brand')).toBe('row');
    expect(example.getAttribute('data-link-style')).toBe('muted');
    expect(example.classList).toContain('compact');
    expect(find(example, '.brand-row').classList).toContain('claim-end');
    expect(find(example, '.claim').textContent).toContain('Quiet websites');
    expect(find(example, '.columns-region').firstElementChild?.tagName).toBe('BX-NAVIGATION');
    expect(find(example, '.brand-grid bx-operator-block').getAttribute('data-link-style')).toBe(
      'muted',
    );
  });

  describe('header', () => {
    const headers = (root: HTMLElement): HTMLElement[] =>
      Array.from(
        root.querySelectorAll<HTMLElement>('#site-header bx-public-header:not([data-task-pages])'),
      );

    it('shows the desktop bar, the phone bar and the open menu, live, at the defaults of a website', async () => {
      const { root } = await render();

      expect(headers(root).map(header => header.getAttribute('data-bar'))).toEqual([
        'desktop',
        'phone',
        'menu',
      ]);
      expect(headers(root).map(header => header.getAttribute('data-nav'))).toEqual([
        'start',
        'start',
        'start',
      ]);
      expect(find(root, '[data-testid="header-menu"] .open-menu bx-navigation')).not.toBeNull();
      // the header examples are not inert as a whole: the menus, the account entry and the menu button work
      expect(root.querySelector('#site-header [inert] bx-language-menu')).toBeNull();
    });

    it.each([
      ['align', 'center', '[data-nav="center"]'],
      ['navigation', 'false', '[data-nav="none"]'],
      ['logo', 'mark', 'bx-logo[data-variant="mark"]'],
    ])('switches %s to %s in every example', async (option, value, selector) => {
      const { fixture, root } = await render();

      find<HTMLInputElement>(
        root,
        `[data-testid="header-${option}"] input[value="${value}"]`,
      ).click();
      fixture.detectChanges();
      await fixture.whenStable();

      for (const header of headers(root)) {
        expect(header.matches(selector) || header.querySelector(selector) !== null).toBe(true);
      }
      expect(find(root, '#site-header details pre code').textContent).toContain(
        `${option}: ${option === 'navigation' ? value : `'${value}'`},`,
      );
    });

    it('drops the open menu for the focused header and the account entry when it is hidden', async () => {
      const { fixture, root } = await render();

      find<HTMLInputElement>(
        root,
        '[data-testid="header-navigation"] input[value="false"]',
      ).click();
      find<HTMLInputElement>(root, '[data-testid="header-account"] input[value="false"]').click();
      fixture.detectChanges();
      await fixture.whenStable();

      expect(headers(root)).toHaveLength(2);
      for (const header of headers(root))
        expect(header.querySelector('bx-account-entry')).toBeNull();
      expect(root.querySelector('#site-header .menu-button')).toBeNull();
    });

    it('has a table of the options with values, default and effect', async () => {
      const { root } = await render();
      const rows = Array.from(root.querySelectorAll('[data-testid="header-options"] tbody tr'));

      expect(
        rows.map(row => Array.from(row.querySelectorAll('code')).map(cell => cell.textContent)),
      ).toEqual([
        ['align', "'start' | 'center'", "'start'"],
        ['navigation', 'true | false', 'true'],
        ['account', 'true | false', 'true'],
        ['logo', "'full' | 'wordmark' | 'mark'", "'full'"],
      ]);
      expect(
        rows.every(row => (row.querySelector('td:last-child')?.textContent ?? '').length > 20),
      ).toBe(true);
    });

    it('lists the same options for narrow screens, with values, default and effect', async () => {
      const { root } = await render();
      const items = Array.from(root.querySelectorAll('[data-testid="header-option-list"] > li'));

      expect(items.map(item => find(item, 'code').textContent)).toEqual([
        'align',
        'navigation',
        'account',
        'logo',
      ]);
      const logoOption = items[3];
      if (!logoOption) throw new Error('The logo option is missing.');
      expect(Array.from(logoOption.querySelectorAll('code'), code => code.textContent)).toEqual([
        'logo',
        "'full' | 'wordmark' | 'mark'",
        "'full'",
      ]);
      expect(logoOption.textContent).toMatch(
        /^\s*logo: 'full' \| 'wordmark' \| 'mark'\s+\(Default 'full'\)\. /,
      );
      expect(logoOption.textContent).toContain('layout.logoHeight');
    });

    it('lets the desktop bar scroll sideways in a named, focusable region', async () => {
      const { root } = await render();
      const region = find(root, '[data-testid="header-desktop"]');

      expect(region.getAttribute('role')).toBe('region');
      expect(region.getAttribute('tabindex')).toBe('0');
      expect(region.getAttribute('aria-label')).toBe('Desktop bar (from 1024 px)');
    });
  });
});
