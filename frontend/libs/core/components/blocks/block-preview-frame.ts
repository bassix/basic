import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** The widths of the preview frame in pixels: phone, tablet and desktop. */
export const PREVIEW_WIDTHS = [390, 1024, 1440] as const;
export type PreviewWidth = (typeof PREVIEW_WIDTHS)[number];

/**
 * The frame of the block preview (R-32-53): the blocks inside are laid out for exactly `width` pixels, whatever the
 * window, and the stage scrolls sideways when the window is narrower. The frame is the container `blocks-preview`, so
 * the block components follow its width and not the width of the window; the padding sits on the canvas inside, which
 * keeps the frame as wide as the page it stands for. `available` follows the parent's content width, including
 * on phones where page gutters leave less than 390 pixels for the preview.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-block-preview-frame',
  styleUrl: './block-preview-frame.scss',
  host: { '[attr.data-width]': 'width()' },
  template: `<div class="stage"><div class="frame"><div class="canvas"><ng-content /></div></div></div>`,
})
export class BlockPreviewFrame {
  public readonly width = input<PreviewWidth | 'available'>(1440);
}
