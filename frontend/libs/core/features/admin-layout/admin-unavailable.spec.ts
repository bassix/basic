import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { BehaviorSubject } from 'rxjs';

import { AdminUnavailable } from './admin-unavailable';

const STATISTICS_OFF = {
  en: 'The module Statistics is switched off.',
  de: 'Das Modul Statistik ist ausgeschaltet.',
  fr: 'Le module Statistiques est désactivé.',
  es: 'El módulo Estadísticas está desactivado.',
  it: 'Il modulo Statistiche è disattivato.',
  nl: 'De module Statistieken is uitgeschakeld.',
  pl: 'Moduł Statystyki jest wyłączony.',
};

describe('AdminUnavailable', () => {
  it.each(SUPPORTED_LOCALES)(
    'uses approved module names and neutral fallback in %s',
    async locale => {
      const query = new BehaviorSubject(convertToParamMap({}));
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]),
          { provide: ActivatedRoute, useValue: { queryParamMap: query } },
          provideTransloco({
            config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
            loader: AdminTranslationLoader,
          }),
        ],
      });
      await TestBed.inject(AdminLanguage).choose(locale);
      const texts = TestBed.inject(TranslocoService);

      for (const module of [
        'contact',
        'customers',
        'comments',
        'blog',
        'newsletter',
        'statistics',
        'unknown-canary',
      ]) {
        query.next(convertToParamMap({ module }));
        const fixture = TestBed.createComponent(AdminUnavailable);
        fixture.detectChanges();
        const root = fixture.nativeElement as HTMLElement;
        const key = module === 'unknown-canary' ? 'generic' : module;

        expect(root.querySelector('.note')?.textContent?.trim()).toBe(
          texts.translate('admin.unavailable.admin', {
            name: texts.translate<string>(`admin.moduleNames.${key}`),
          }),
        );
        expect(root.textContent).not.toContain('unknown-canary');
        if (module === 'statistics') {
          expect(root.querySelector('.note')?.textContent?.trim()).toBe(STATISTICS_OFF[locale]);
        }
        expect(root.querySelectorAll('button, a')).toHaveLength(1);
        fixture.destroy();
      }
    },
  );

  it('names a module of the build-out by the name it wrote and never shows an id or a key', async () => {
    const query = new BehaviorSubject(convertToParamMap({ module: 'project_services' }));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParamMap: query } },
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
      ],
    });
    await TestBed.inject(AdminLanguage).choose('en');
    TestBed.inject(TranslocoService).setTranslation(
      { project: { services: { name: 'Services' } } },
      'en',
      { merge: true },
    );
    const note = (): string | undefined => {
      const fixture = TestBed.createComponent(AdminUnavailable);
      fixture.detectChanges();

      return (fixture.nativeElement as HTMLElement).querySelector('.note')?.textContent?.trim();
    };

    expect(note()).toBe('The module Services is switched off.');

    query.next(convertToParamMap({ module: 'project_canary' }));

    expect(note()).toBe('The module Module is switched off.');
  });
});
