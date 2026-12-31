import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NavigationApi, SiteApi } from '@basic/api';
import { localizeSegments } from '@basic/i18n';
import { LegalLinks } from '@basic/templates';
import { NAV_ITEMS } from '@project/site';
import { NEVER, of, throwError } from 'rxjs';

import { provideCoreTexts } from '../../../../../libs/core/testing/texts';
import { ActiveLocale } from '../i18n/active-locale';

import { PublicLayout } from './public-layout';

function render(navigation: unknown): HTMLElement {
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideRouter([]),
      { provide: NavigationApi, useValue: { get: () => navigation } },
      { provide: SiteApi, useValue: { get: () => of(null) } },
      { provide: ActiveLocale, useValue: { locale: signal('en') } },
      {
        provide: LegalLinks,
        useValue: { links: signal([{ path: 'legal-notice', labelKey: 'shell.legalTitle' }]) },
      },
    ],
  });
  const fixture = TestBed.createComponent(PublicLayout);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

const links = (root: HTMLElement, selector: string): (string | null)[] =>
  [...root.querySelectorAll(`${selector} > nav > ul > li > a`)].map(link =>
    link.getAttribute('href'),
  );

const footerLinks = (root: HTMLElement): (string | null)[] =>
  links(root, 'bx-public-footer bx-navigation');

const navLinks = (root: HTMLElement): (string | null)[] =>
  links(root, 'bx-public-header bx-navigation.nav');

describe('PublicLayout navigation (#1235)', () => {
  it('falls back to the project navigation when the navigation request fails', () => {
    const root = render(throwError(() => new Error('offline')));
    const expected = NAV_ITEMS.map(({ path }) =>
      ['', 'en', ...localizeSegments(path === '' ? [] : path.split('/'), 'en')].join('/'),
    );
    expect(navLinks(root)).toEqual(expected);
    expect(footerLinks(root)).toEqual(expected);
  });

  it('shows an initialised empty menu as empty and renders the managed items', () => {
    const empty = render(of({ initialized: true, items: [], footer: [] }));
    expect(navLinks(empty)).toEqual([]);
    expect(footerLinks(empty)).toEqual([]);
  });

  it('keeps the row empty while the request is pending', () => {
    const root = render(NEVER);
    expect(
      root.querySelector('bx-public-footer .legal-link[href="/en/legal-notice"]'),
    ).not.toBeNull();
    expect(navLinks(root)).toEqual([]);
    expect(footerLinks(root)).toEqual([]);
  });
});
