import { type BlockImage } from '../components/blocks/block';
import { type BlockSampleAssets } from '../components/blocks/block-samples';

const photo = (name: string): BlockImage => ({
  alt: name,
  variants: [{ url: `/assets/test-${name}.jpg`, width: 960, height: 640, mime: 'image/jpeg' }],
});

/** Synthetic public projections for tests only; these addresses are never a production catalogue. */
export const TEST_BLOCK_SAMPLE_ASSETS: BlockSampleAssets = {
  photos: [photo('entrance'), photo('workbench'), photo('chair')],
  darkPhotos: [photo('entrance-dark'), photo('workbench-dark'), photo('chair-dark')],
  film: 'https://player.vimeo.com/video/123',
};
