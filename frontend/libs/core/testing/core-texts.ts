import { Injectable } from '@angular/core';
import { type Translation, type TranslocoLoader } from '@jsverse/transloco';

/** Transloco loader for specs that want the real English texts of the components (`core.json`) instead of keys. */
@Injectable()
export class CoreTexts implements TranslocoLoader {
  public getTranslation(): Promise<Translation> {
    return import('@basic/i18n/en/core.json').then(module => module.default as Translation);
  }
}
