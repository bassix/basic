import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Icon } from '@basic/components';

/** The stand-in of a document in the gallery, where an image shows its preview: a page icon and the type (`PDF`). */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  selector: 'bx-media-document-tile',
  styleUrl: './media-document-tile.scss',
  template: '<bx-icon name="article" /><span>{{ type() }}</span>',
})
export class MediaDocumentTile {
  public readonly type = input.required<string>();
}
