import { ChangeDetectionStrategy, Component, contentChildren } from '@angular/core';

import { Tile } from './tile';

/**
 * Template of the tile grid: puts `bx-tile` elements in three columns, in one column on small screens. Two tiles share
 * the row, so that no empty third column stays beside them.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-tile-grid',
  styleUrl: './tile-grid.scss',
  template:
    '<div class="tiles" role="list" [class.pair]="tiles().length === 2"><ng-content /></div>',
})
export class TileGrid {
  protected readonly tiles = contentChildren(Tile);
}
