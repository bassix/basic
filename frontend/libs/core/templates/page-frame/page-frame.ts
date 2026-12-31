import { ChangeDetectionStrategy, Component, ViewEncapsulation } from '@angular/core';

/**
 * The page frame: one CSS grid with the named lines `full`, `content` and `reading`, the single place that sets
 * the page width and the page gutter (tokens `layout.gutter`, `layout.contentMaxWidth`, `layout.readingMeasure`). The
 * public header, the main area and the footer each sit in one, so their edges are the same by construction, from a
 * phone to a 4K monitor. A child lands in the `content` column; a page that needs more passes the grid on to its
 * children (`frame-full frame-subgrid` on its host) and lets one child use the `full` column (a banner edge to edge) or
 * the `reading` column (running text that starts at the content edge). Not encapsulated, because the children are
 * projected content.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  selector: 'bx-page-frame',
  styleUrl: './page-frame.scss',
  template: '<ng-content />',
})
export class PageFrame {}
