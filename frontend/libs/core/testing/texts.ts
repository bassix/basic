import { Injectable, type EnvironmentProviders } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { LiteralParamsTranspiler } from '@basic/i18n/src/literal-transpiler';
import {
  type Translation,
  type TranslocoLoader,
  TranslocoService,
  provideTransloco,
  provideTranslocoTranspiler,
} from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

const CORE: Record<Locale, () => Promise<{ default: Translation }>> = {
  en: () => import('@basic/i18n/en/core.json'),
  de: () => import('@basic/i18n/de/core.json'),
  pl: () => import('@basic/i18n/pl/core.json'),
  fr: () => import('@basic/i18n/fr/core.json'),
  es: () => import('@basic/i18n/es/core.json'),
  nl: () => import('@basic/i18n/nl/core.json'),
  it: () => import('@basic/i18n/it/core.json'),
};

@Injectable()
class CoreTexts implements TranslocoLoader {
  public getTranslation(lang: string): Promise<Translation> {
    return CORE[lang as Locale]().then(module => module.default);
  }
}

/**
 * Transloco for a spec of a component: the real texts of `core.json` in all seven languages, English active, and the
 * transpiler of the apps. Switch the language with `useLanguage` and call `fixture.detectChanges()` again.
 */
export function provideCoreTexts(): EnvironmentProviders[] {
  return [
    ...provideTransloco({
      config: {
        availableLangs: [...SUPPORTED_LOCALES],
        defaultLang: 'en',
        reRenderOnLangChange: true,
      },
      loader: CoreTexts,
    }),
    provideTranslocoTranspiler(LiteralParamsTranspiler),
  ];
}

/** Loads the texts of a language and makes it the active one; wait for it before the first render. */
export async function useLanguage(lang: Locale = 'en'): Promise<void> {
  const transloco = TestBed.inject(TranslocoService);

  await firstValueFrom(transloco.load(lang));
  transloco.setActiveLang(lang);
}

/** What must not stand in a text about a document: the word for an image, or a form that agrees with it. */
export const IMAGE_WORDS: Record<Locale, RegExp> = {
  en: /\bimages?\b/i,
  de: /bild/i,
  fr: /\bimages?\b|prête|utilisée|publiée/i,
  es: /im[aá]gen|publicada|pie de foto/i,
  it: /immagin|rilasciat[ae]\b|pronta|usata/i,
  nl: /afbeelding/i,
  pl: /obraz/i,
};
