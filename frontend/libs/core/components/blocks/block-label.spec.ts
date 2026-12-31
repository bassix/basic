import { TestBed } from '@angular/core/testing';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { type Translation, TranslocoService } from '@jsverse/transloco';

import { blockSummary } from '../../contexts/content/admin/content-editor/page-content-section/content-presentation';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { blockTypeDescription, blockTypeLabel } from './block-label';
import { BlockRegistry, provideBlockComponents } from './block-registry';
import { TextBlock } from './text-block';

it.each(SUPPORTED_LOCALES)(
  'uses the project admin label in menus and summaries in %s, without loading its renderer',
  async locale => {
    const load = jest.fn(() => Promise.resolve(TextBlock));
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        provideBlockComponents({
          'x-labelled': {
            loadComponent: load,
            labelKey: 'project.blocks.label',
            descriptionKey: 'project.blocks.description',
          },
        }),
      ],
    });
    await useLanguage(locale);
    const admin = (await import(`../../i18n/${locale}/admin.json`)) as { default: Translation };
    const text = TestBed.inject(TranslocoService);
    const label = text.translate<string>('blockExamples.projectType');
    text.setTranslation(
      { project: { blocks: { label, description: label } }, admin: admin.default },
      locale,
      {
        merge: true,
      },
    );
    const registry = TestBed.inject(BlockRegistry);
    expect(blockTypeLabel('x-labelled', registry, text)).toBe(label);
    expect(blockTypeLabel('x-without-label', registry, text)).toBe('x-without-label');
    expect(blockTypeLabel('text', registry, text)).toBe(text.translate('admin.blocks.types.text'));
    expect(blockSummary(['x-labelled', 'x-without-label'], text, registry)).toContain(
      `${label}, x-without-label`,
    );
    expect(registry.labels('x-labelled').descriptionKey).toBe('project.blocks.description');
    expect(blockTypeDescription('x-labelled', registry, text)).toBe(label);
    expect(blockTypeDescription('x-without-label', registry, text)).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  },
);
