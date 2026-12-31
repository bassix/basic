import { type Translation } from '@jsverse/transloco';
import { SITE_LOCALES } from '@project/site';

import { PreviewTranslationLoader } from './preview-translation-loader';

it.each(SITE_LOCALES)(
  'merges the real public project catalogue for %s into preview texts',
  async locale => {
    const project = (await import(`../../../../libs/project/i18n/${locale}/pages.json`)) as {
      default: Translation;
    };
    const result = await new PreviewTranslationLoader().getTranslation(locale);
    expect(result).toMatchObject(project.default);
    expect(result['admin']).toBeDefined();
    expect(result['media']).toBeDefined();
  },
);
