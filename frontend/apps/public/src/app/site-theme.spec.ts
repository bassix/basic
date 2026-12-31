import { DOCUMENT } from '@angular/common';
import { ApplicationInitStatus, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SiteApi, type SitePublic } from '@basic/api';
import { type SiteTheme } from '@basic/basics';
import { THEME_DEFAULT, THEME_STYLE, THEME_STYLE_ID, ThemeService } from '@basic/components';
import { Subject, delay, of, throwError } from 'rxjs';

import { SITE_THEME_TIMEOUT_MS, provideSiteTheme } from './site-theme';

const site = (primary: string | null, fontPreset: string | null = null): SitePublic => ({
  siteName: 'Acme',
  defaultLocale: 'en',
  locales: ['en'],
  theme: { seeds: { primary, secondary: 'bad', tertiary: null }, fontPreset },
  legal: { templateNotice: false },
});

/** A stand-in for the resolver: theme, scheme and the stored theme it was given (primary seed / preset). */
const fakeStyle = (theme: string, scheme: string | null, stored?: SiteTheme): string =>
  `${theme} ${scheme} ${stored === undefined ? '-' : `${stored.seeds?.primary ?? ''}/${stored.fontPreset ?? ''}`}`;

async function render(answer: ReturnType<SiteApi['get']>, chosen = 'basic'): Promise<string> {
  TestBed.configureTestingModule({
    providers: [
      // asynchronous like a real HTTP answer, which arrives after the page's style block exists
      { provide: SiteApi, useValue: { get: () => answer.pipe(delay(0)) } },
      { provide: THEME_DEFAULT, useValue: 'basic' },
      { provide: ThemeService, useValue: { theme: signal(chosen) } },
      { provide: THEME_STYLE, useValue: fakeStyle },
      provideSiteTheme(),
    ],
  });
  const document = TestBed.inject(DOCUMENT);
  const element = document.createElement('style');

  element.id = THEME_STYLE_ID;
  element.textContent = 'theme only';
  document.head.appendChild(element);
  await TestBed.inject(ApplicationInitStatus).donePromise;
  await new Promise(resolve => setTimeout(resolve, 0));
  element.remove();

  return element.textContent ?? '';
}

/** Runs the initializers with a pending `/api/site` and returns the document; the style element stays in place. */
async function startedWith(answer: Subject<SitePublic>): Promise<Document> {
  TestBed.configureTestingModule({
    providers: [
      { provide: SiteApi, useValue: { get: () => answer.asObservable() } },
      { provide: THEME_DEFAULT, useValue: 'basic' },
      { provide: ThemeService, useValue: { theme: signal('basic') } },
      { provide: THEME_STYLE, useValue: fakeStyle },
      provideSiteTheme(),
    ],
  });
  const document = TestBed.inject(DOCUMENT);
  const element = document.createElement('style');

  element.id = THEME_STYLE_ID;
  element.textContent = 'theme only';
  document.head.appendChild(element);
  await TestBed.inject(ApplicationInitStatus).donePromise;

  return document;
}

describe('provideSiteTheme', () => {
  it('writes the site theme in both schemes again with the stored theme of /api/site', async () => {
    expect(await render(of(site('#b91c1c')))).toBe('basic null #b91c1c/');
  });

  it('writes the site theme again for a typeface preset without seeds', async () => {
    expect(await render(of(site(null, 'serif')))).toBe('basic null /serif');
  });

  it('keeps a theme the visitor chose in its own colours, both schemes', async () => {
    expect(await render(of(site('#b91c1c', 'system')), 'indigo')).toBe(
      'indigo null -basic null #b91c1c/system',
    );
  });

  it('keeps the theme block without seeds and preset, with malformed ones, or when /api/site fails', async () => {
    expect(await render(of(site(null)))).toBe('theme only');
    TestBed.resetTestingModule();
    expect(await render(of(site('red', 'comic')))).toBe('theme only');
    TestBed.resetTestingModule();
    expect(await render(throwError(() => new Error('down')))).toBe('theme only');
  });

  it('keeps the theme block when the resolver refuses the stored colours', async () => {
    TestBed.overrideProvider(THEME_STYLE, {
      useValue: () => {
        throw new Error('contrast');
      },
    });
    expect(await render(of(site('#b91c1c')))).toBe('theme only');
  });

  it('does not hold the start of the render: the theme arrives while the page renders (#365)', async () => {
    const answer = new Subject<SitePublic>();
    const document = await startedWith(answer);
    const element = document.getElementById(THEME_STYLE_ID);

    expect(element?.textContent).toBe('theme only');
    answer.next(site('#b91c1c'));
    expect(element?.textContent).toBe('basic null #b91c1c/');
    element?.remove();
  });

  it('gives up on /api/site after the time limit', async () => {
    jest.useFakeTimers();

    try {
      const answer = new Subject<SitePublic>();
      const document = await startedWith(answer);

      expect(answer.observed).toBe(true);
      await jest.advanceTimersByTimeAsync(SITE_THEME_TIMEOUT_MS);
      expect(answer.observed).toBe(false);
      expect(document.getElementById(THEME_STYLE_ID)?.textContent).toBe('theme only');
      document.getElementById(THEME_STYLE_ID)?.remove();
    } finally {
      jest.useRealTimers();
    }
  });
});
