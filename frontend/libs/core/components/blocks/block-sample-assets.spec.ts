import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { TestBed } from '@angular/core/testing';
import { SUPPORTED_LOCALES } from '@basic/i18n';

import { TEST_BLOCK_SAMPLE_ASSETS } from '../../testing/block-sample-assets';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { blockImage, blockItems, itemImage } from './block';
import { BUNDLED_BLOCK_SAMPLE_ASSETS } from './block-sample-assets';
import { BLOCK_SAMPLE_ASSETS, BlockSamples } from './block-samples';

it('keeps custom photos without dark variants free of bundled artwork', async () => {
  const { photos, film } = TEST_BLOCK_SAMPLE_ASSETS;
  TestBed.configureTestingModule({
    providers: [provideCoreTexts(), { provide: BLOCK_SAMPLE_ASSETS, useValue: { photos, film } }],
  });
  await useLanguage();
  const samples = TestBed.inject(BlockSamples).samples('en');
  for (const type of ['image', 'textImage', 'gallery']) {
    const sample = samples.find(sample => sample.type === type);
    if (sample === undefined) throw new Error(`Missing ${type} sample`);
    if (type === 'gallery') {
      const images = blockItems(sample.block, 'images');
      expect(images).toHaveLength(photos.length);
      for (const [index, image] of images.entries()) {
        expect(itemImage(image, 'media')?.variants).toEqual(photos[index]?.variants);
        expect(image).not.toHaveProperty('darkMedia');
      }
    } else {
      expect(blockImage(sample.block, 'media')?.variants).toEqual(photos[0].variants);
      expect(sample.block.fields).not.toHaveProperty('darkMedia');
    }
  }
});

it('ships every synthetic sample file in both applications beneath their base URLs', () => {
  const frontend = join(__dirname, '../../../..');
  const workspace = JSON.parse(readFileSync(join(frontend, 'angular.json'), 'utf8')) as {
    projects: Record<string, { architect: { build: { options: { assets: object[] } } } }>;
  };
  for (const app of ['public', 'admin']) {
    expect(workspace.projects[app]?.architect.build.options.assets).toContainEqual({
      glob: '**/*',
      input: 'assets/block-samples',
      output: 'assets/block-samples/',
    });
  }
  const darkPhotos = BUNDLED_BLOCK_SAMPLE_ASSETS.darkPhotos ?? [];
  expect(darkPhotos).toHaveLength(3);
  for (const [index, photo] of BUNDLED_BLOCK_SAMPLE_ASSETS.photos.entries()) {
    const lightUrl = photo.variants[0]?.url;
    const darkUrl = darkPhotos[index]?.variants[0]?.url;
    if (lightUrl === undefined || darkUrl === undefined) throw new Error('Missing sample artwork');
    expect(darkUrl).not.toBe(lightUrl);
    expect(readFileSync(join(frontend, darkUrl), 'utf8')).not.toBe(
      readFileSync(join(frontend, lightUrl), 'utf8'),
    );
  }
  const paths = [
    ...BUNDLED_BLOCK_SAMPLE_ASSETS.photos.flatMap(photo =>
      photo.variants.map(variant => variant.url),
    ),
    ...darkPhotos.flatMap(photo => photo.variants.map(variant => variant.url)),
    BUNDLED_BLOCK_SAMPLE_ASSETS.film,
  ];
  for (const path of paths) {
    expect(path).toMatch(/^assets\/block-samples\/[a-z]+(?:-dark)?\.(svg|mp4)$/);
    const file = join(frontend, path);
    expect(statSync(file).size).toBeGreaterThan(100);
    expect(statSync(file).size).toBeLessThan(2_000_000);
    for (const base of ['https://starter.example/', 'https://starter.example/admin/']) {
      const resolved = new URL(path, base);
      expect(resolved.origin).toBe('https://starter.example');
      expect(resolved.pathname).toBe(new URL(base).pathname + path);
    }
  }
  expect(
    readFileSync(join(frontend, BUNDLED_BLOCK_SAMPLE_ASSETS.film)).subarray(4, 8).toString(),
  ).toBe('ftyp');
});

it.each(SUPPORTED_LOCALES)(
  '%s has every core sample available without custom assets or media content',
  async locale => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
    await useLanguage(locale);
    const samples = TestBed.inject(BlockSamples).samples(locale);
    expect(samples.map(sample => sample.type)).toEqual([
      'text',
      'image',
      'gallery',
      'textImage',
      'quote',
      'cta',
      'embed',
    ]);
    expect(samples.every(sample => sample.available)).toBe(true);
    expect(JSON.stringify(samples)).not.toMatch(/https?:|blockExamples\.sample\./);
    expect(samples.find(sample => sample.type === 'embed')?.block.fields['url']).toBe(
      BUNDLED_BLOCK_SAMPLE_ASSETS.film,
    );
  },
);
