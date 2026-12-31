import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, UrlSegment } from '@angular/router';
import { KNOWN_LOCALES, defineLocales } from '@basic/i18n';

import { localeMatch } from './locale-match';

function match(path: string): unknown {
  return TestBed.runInInjectionContext(() =>
    localeMatch({}, [new UrlSegment(path, {})], new ActivatedRouteSnapshot()),
  );
}

describe('localeMatch', () => {
  it('matches the seven language prefixes', () => {
    for (const lang of ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']) {
      expect(match(lang)).toBe(true);
    }
  });

  it('rejects other segments', () => {
    expect(match('sv')).toBe(false);
    expect(match('EN')).toBe(false);
    expect(match('admin')).toBe(false);
  });
});

describe('localeMatch of a build-out with de, en, fr, it, nl', () => {
  beforeEach(() => {
    defineLocales({ locales: ['de', 'en', 'fr', 'it', 'nl'], defaultLocale: 'de' });
  });

  afterEach(() => {
    defineLocales({ locales: KNOWN_LOCALES, defaultLocale: 'en' });
  });

  it('matches the configured languages and falls through for pl and es', () => {
    for (const lang of ['de', 'en', 'fr', 'it', 'nl']) {
      expect(match(lang)).toBe(true);
    }

    expect(match('pl')).toBe(false);
    expect(match('es')).toBe(false);
  });
});
