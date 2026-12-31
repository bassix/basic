import { TestBed } from '@angular/core/testing';
import {
  BLOCK_SAMPLE_ASSETS,
  BLOCK_SAMPLE_TYPES,
  BlockRegistry,
  BlockSamples,
  TextBlock,
  blockEmbed,
  blockHref,
  blockHtml,
  provideBlockComponents,
} from '@basic/components';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';

import { TEST_BLOCK_SAMPLE_ASSETS } from '../../core/testing/block-sample-assets';
import { provideCoreTexts, useLanguage } from '../../core/testing/texts';

import { projectBlockProviders } from './index';

describe('the shared block sample catalogue', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        ...projectBlockProviders,
        provideBlockComponents({ 'x-adoption-canary': TextBlock }),
        { provide: BLOCK_SAMPLE_ASSETS, useValue: TEST_BLOCK_SAMPLE_ASSETS },
      ],
    }),
  );

  it.each(SUPPORTED_LOCALES)(
    '%s has registered sample types with localised public fields and documented variants',
    async locale => {
      await useLanguage(locale);
      const samples = TestBed.inject(BlockSamples).samples(locale);
      const types = samples.map(sample => sample.type);
      const registry = TestBed.inject(BlockRegistry);
      expect(types).toEqual(BLOCK_SAMPLE_TYPES.filter(type => registry.has(type)));
      expect(registry.types()).toEqual(expect.arrayContaining(types));
      const text = TestBed.inject(TranslocoService);
      for (const sample of samples) {
        expect(text.translate<string>(sample.titleKey)).not.toContain('.');
        expect(text.translate<string>(sample.descriptionKey).length).toBeGreaterThan(20);
        expect(sample.available).toBe(true);
        expect(JSON.stringify(sample.block)).not.toMatch(
          /blockExamples\.|original|private|credential/,
        );
      }
      expect(blockHref(samples.find(sample => sample.type === 'cta')?.block.fields['href'])).toBe(
        `/${locale}/contact`,
      );
      const embed = samples.find(sample => sample.type === 'embed');
      expect(embed === undefined ? null : blockEmbed(embed.block, 'url')).toBe(
        TEST_BLOCK_SAMPLE_ASSETS.film,
      );
      expect(
        samples.filter(sample => sample.variants.length === 2).map(sample => sample.type),
      ).toEqual(
        ['image', 'gallery', 'textImage', 'cta', 'embed', 'x-demo'].filter(type =>
          registry.has(type),
        ),
      );
    },
  );

  it('escapes translated rich-text canaries and returns fresh public projections without mutating its sources', async () => {
    await useLanguage();
    const text = TestBed.inject(TranslocoService);
    const canary =
      '<img src="https://foreign.example/canary" onerror="alert(1)"><script>bad()</script>';
    text.setTranslation({ blockExamples: { sample: { heading: canary } } }, 'en', { merge: true });
    const catalogue = TestBed.inject(BlockSamples);
    const before = JSON.stringify(TEST_BLOCK_SAMPLE_ASSETS);
    const first = catalogue.samples('en');
    const textBlock = first.find(sample => sample.type === 'text');
    if (textBlock === undefined) throw new Error('Missing text sample');
    expect(blockHtml(textBlock.block, 'body')).not.toContain('<img');
    expect(blockHtml(textBlock.block, 'body')).toContain('&lt;script&gt;');
    expect(catalogue.samples('en')[0]).not.toBe(first[0]);
    expect(JSON.stringify(TEST_BLOCK_SAMPLE_ASSETS)).toBe(before);
  });
});
