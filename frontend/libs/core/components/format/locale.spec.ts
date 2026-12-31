import { type Signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Locale } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';
import { Subject } from 'rxjs';

import { injectLocale } from './locale';

let changes: Subject<string>;

function setupReader(initial: string): Signal<Locale> {
  changes = new Subject<string>();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: TranslocoService,
        useValue: { getActiveLang: () => initial, langChanges$: changes },
      },
    ],
  });

  return TestBed.runInInjectionContext(() => injectLocale());
}

afterEach(() => {
  changes.complete();
});

describe('injectLocale', () => {
  it('reads the active language at start and follows changes, falling back for unsupported values', () => {
    const locale = setupReader('fr');

    expect(locale()).toBe('fr');

    changes.next('pl');
    expect(locale()).toBe('pl');

    changes.next('fr-FR');
    expect(locale()).toBe('en');

    changes.next('de');
    expect(locale()).toBe('de');

    changes.next('');
    expect(locale()).toBe('en');
  });

  it('falls back to the default language when the active language is unsupported', () => {
    const locale = setupReader('unsupported');

    expect(locale()).toBe('en');

    changes.next('nl');
    expect(locale()).toBe('nl');
  });
});
