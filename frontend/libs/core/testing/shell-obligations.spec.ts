import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';

import { shellProblems } from './shell-obligations';

describe('replacement shell obligations', () => {
  const options = {
    locale: 'en',
    locales: ['en', 'de'],
    cookieSettings: 'Cookie settings',
  } as const;
  const render = (): HTMLElement => {
    const root = TestBed.inject(DOCUMENT).createElement('div');

    root.innerHTML = `
      <header></header>
      <main id="main" tabindex="-1"></main>
      <footer>
        <a href="/en/legal-notice">Legal notice</a>
        <a href="/en/privacy">Privacy</a>
        <button>Cookie settings</button>
        <a href="/en" hreflang="en">English</a>
        <a href="/de" hreflang="de">Deutsch</a>
      </footer>`;

    return root;
  };

  it('accepts native landmarks and equivalent explicit roles', () => {
    const root = render();

    expect(shellProblems(root, options)).toEqual([]);
    root.querySelector('header')?.setAttribute('role', 'banner');
    root.querySelector('footer')?.setAttribute('role', 'contentinfo');
    expect(shellProblems(root, options)).toEqual([]);
  });

  it.each([
    ['header', 'banner'],
    ['footer', 'contentinfo'],
    ['main', 'skip-target'],
    ['a[href="/en/legal-notice"]', 'legal-notice'],
    ['a[href="/en/privacy"]', 'privacy'],
    ['button', 'cookie-settings'],
    ['a[hreflang="de"]', 'languages'],
  ])('refuses a shell missing %s', (selector, obligation) => {
    const root = render();

    root.querySelector(selector)?.remove();
    expect(shellProblems(root, options)).toContain(obligation);
  });

  it('refuses hidden obligations, empty labels and a nonfocusable skip target', () => {
    const root = render();

    root.querySelector('header')?.setAttribute('hidden', '');
    root.querySelector('main')?.removeAttribute('tabindex');
    root.querySelector('button')?.setAttribute('disabled', '');
    root.querySelector('a[href="/en/privacy"]')?.replaceChildren();
    expect(shellProblems(root, options)).toEqual([
      'banner',
      'skip-target',
      'privacy',
      'cookie-settings',
    ]);
  });

  it('requires neither cookie settings when off nor a switch for one language', () => {
    const root = render();

    root.querySelector('button')?.remove();
    root.querySelector('a[hreflang="de"]')?.remove();
    expect(shellProblems(root, { ...options, locales: ['en'], cookieSettings: null })).toEqual([]);
  });
});
