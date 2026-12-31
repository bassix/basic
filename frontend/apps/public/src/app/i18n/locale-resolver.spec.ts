import { TestBed } from '@angular/core/testing';
import {
  type ActivatedRouteSnapshot,
  convertToParamMap,
  type RouterStateSnapshot,
} from '@angular/router';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco, type TranslocoLoader, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { localeResolver } from './locale-resolver';

const STATE = {} as RouterStateSnapshot;

function routeFor(lang: string): ActivatedRouteSnapshot {
  return { paramMap: convertToParamMap({ lang }) } as ActivatedRouteSnapshot;
}

describe('localeResolver', () => {
  it('rejects when the translation loader rejects with a missing chunk', async () => {
    const missing = new TypeError(
      'Failed to fetch dynamically imported module: https://example.test/chunk-de.js',
    );
    const getTranslation = jest.fn((lang: string) =>
      lang === 'en' ? Promise.resolve({ home: { title: 'Home' } }) : Promise.reject(missing),
    );
    class StubLoader implements TranslocoLoader {
      public readonly getTranslation = getTranslation;
    }

    TestBed.configureTestingModule({
      providers: [
        provideTransloco({
          config: {
            availableLangs: [...SUPPORTED_LOCALES],
            defaultLang: 'en',
            fallbackLang: 'en',
          },
          loader: StubLoader,
        }),
      ],
    });
    // Cache the fallback language first, as on an already open page.
    await firstValueFrom(TestBed.inject(TranslocoService).load('en'));

    await expect(
      Promise.resolve(TestBed.runInInjectionContext(() => localeResolver(routeFor('de'), STATE))),
    ).rejects.toBe(missing);
  });

  it('loads the catalogue, activates the language and sets html lang', async () => {
    class StubLoader implements TranslocoLoader {
      public getTranslation(lang: string) {
        return Promise.resolve({ greeting: `hello-${lang}` });
      }
    }

    TestBed.configureTestingModule({
      providers: [
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: StubLoader,
        }),
      ],
    });

    const resolved = await Promise.resolve(
      TestBed.runInInjectionContext(() => localeResolver(routeFor('de'), STATE)),
    );

    expect(resolved).toBe('de');
    expect(TestBed.inject(TranslocoService).getActiveLang()).toBe('de');
    expect(TestBed.inject(TranslocoService).translate('greeting')).toBe('hello-de');
    expect(document.documentElement.getAttribute('lang')).toBe('de');
  });
});
