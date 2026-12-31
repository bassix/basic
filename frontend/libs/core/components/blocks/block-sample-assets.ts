import { type BlockImage } from './block';

/** Public renditions only. The catalogue never queries drafts, originals or the media library. */
export interface BlockSampleAssets {
  readonly photos: readonly [BlockImage, BlockImage, BlockImage];
  readonly darkPhotos?: readonly [BlockImage, BlockImage, BlockImage];
  readonly film: string;
}

const illustration = (name: string): BlockImage => ({
  alt: '',
  variants: [
    {
      url: 'assets/block-samples/' + name + '.svg',
      width: 1200,
      height: 800,
      mime: 'image/svg+xml',
    },
  ],
});

/** Bundled synthetic fixtures resolve beneath either application's base URL. */
export const BUNDLED_BLOCK_SAMPLE_ASSETS: BlockSampleAssets = {
  photos: [illustration('entrance'), illustration('workbench'), illustration('chair')],
  darkPhotos: [
    illustration('entrance-dark'),
    illustration('workbench-dark'),
    illustration('chair-dark'),
  ],
  film: 'assets/block-samples/workshop.mp4',
};
