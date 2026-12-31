import { Injectable, InjectionToken, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';

import { type PublicBlock } from './block';
import { BlockRegistry } from './block-registry';
import { type BlockSampleAssets, BUNDLED_BLOCK_SAMPLE_ASSETS } from './block-sample-assets';

export const BLOCK_SAMPLE_TYPES = [
  'text',
  'image',
  'gallery',
  'textImage',
  'quote',
  'cta',
  'embed',
  'x-demo',
] as const;

export { type BlockSampleAssets, BUNDLED_BLOCK_SAMPLE_ASSETS } from './block-sample-assets';

/** A build-out may supply public renditions; the starter always has its bundled fixtures. */
export const BLOCK_SAMPLE_ASSETS = new InjectionToken<BlockSampleAssets | null>(
  'BLOCK_SAMPLE_ASSETS',
  {
    providedIn: 'root',
    factory: () => BUNDLED_BLOCK_SAMPLE_ASSETS,
  },
);

export interface BlockSample {
  readonly type: string;
  readonly titleKey: string;
  readonly descriptionKey: string;
  readonly block: PublicBlock;
  readonly variants: readonly string[];
  readonly available: boolean;
}

export function blockSampleTitle(type: string): string {
  return type === 'x-demo' ? 'blockExamples.projectType' : `admin.blocks.types.${type}`;
}

/** One synthetic, localised public projection for both the editor and the style guide. */
@Injectable({ providedIn: 'root' })
export class BlockSamples {
  private readonly text = inject(TranslocoService);
  private readonly registry = inject(BlockRegistry);
  private readonly assets = inject(BLOCK_SAMPLE_ASSETS) ?? BUNDLED_BLOCK_SAMPLE_ASSETS;

  public samples(locale: Locale): readonly BlockSample[] {
    const t = (key: string): string =>
      this.text.translate<string>(`blockExamples.sample.${key}`, {}, locale);
    const html = (value: string): string =>
      value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const heading = t('heading');
    const paragraphs = t('body')
      .split(/(?<=\.) /)
      .map(line => `<p>${html(line)}</p>`)
      .join('');
    const body = {
      html: `<h3>${html(heading)}</h3>${paragraphs}<ul><li>${html(t('visiting'))}</li><li>${html(t('booking'))}</li></ul>`,
    };
    const subjects = ['entrance', 'workbench', 'chair'].map(key => t(key));
    const photos = subjects.map((alt, index) => {
      const source = this.assets.photos[index];
      return source === undefined ? null : { ...source, alt };
    });
    const darkFields = subjects.map((alt, index) => {
      const source = this.assets.darkPhotos?.[index];
      return source === undefined ? {} : { darkMedia: { ...source, alt } };
    });
    const href = `/${locale}/contact`;
    const entries: readonly [string, Readonly<Record<string, unknown>>, readonly string[]][] = [
      ['text', { body }, []],
      [
        'image',
        { media: photos[0], ...darkFields[0], alt: subjects[0], caption: subjects[0] },
        ['full', 'measure'],
      ],
      [
        'gallery',
        {
          images: subjects.map((alt, index) => ({
            media: photos[index],
            ...darkFields[index],
            alt,
            caption: alt,
          })),
        },
        ['grid', 'strip'],
      ],
      [
        'textImage',
        { body, media: photos[0], ...darkFields[0], alt: subjects[0] },
        ['right', 'left'],
      ],
      ['quote', { quote: t('quotation'), author: 'Alex Morgan', source: null }, []],
      [
        'cta',
        { heading, text: { html: paragraphs }, label: t('cta'), href },
        ['primary', 'secondary'],
      ],
      [
        'embed',
        { url: this.assets.film, title: heading, caption: t('body') },
        ['wide', 'standard'],
      ],
      [
        'x-demo',
        {
          heading,
          intro: { html: paragraphs },
          more: href,
          cards: subjects.map((title, index) => ({ title, href, photo: photos[index] })),
        },
        ['light', 'dark'],
      ],
    ];
    return entries
      .filter(([type]) => this.registry.has(type))
      .map(([type, fields, variants]) => ({
        type,
        titleKey: blockSampleTitle(type),
        descriptionKey: `blockExamples.descriptions.${type}`,
        block: {
          id: `sample-${type}`,
          type,
          ...(variants[0] === undefined ? {} : { variant: variants[0] }),
          fields,
        },
        variants,
        available: true,
      }));
  }
}
