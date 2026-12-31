import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  booleanAttribute,
  inject,
  input,
  isDevMode,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon, type IconName } from '@basic/components';

/**
 * A tile of the tile grid: an icon, a heading, a text (the content) and an optional link. The surface is the variant
 * surface with a 1 px outline and no shadow; the outline turns primary when the pointer is over the tile. A tile
 * without `href` is plain text, as the starter's tiles are until their pages exist.
 * The `media` slot takes a photo (`bx-picture`) above the icon.
 * A tile with `href` is one stretched link over the whole surface (named by `linkLabel` or the heading); no other
 * interactive element may be projected into it, and dev mode warns if one is.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'listitem' },
  imports: [Icon, RouterLink],
  selector: 'bx-tile',
  styleUrl: './tile.scss',
  templateUrl: './tile.html',
})
export class Tile {
  public readonly icon = input.required<IconName>();
  public readonly heading = input.required<string>();
  /** Level of the heading (2 to 6), one below the heading of the surrounding section. */
  public readonly level = input<2 | 3 | 4 | 5 | 6>(3);
  /** Router address of the link; leave empty for a tile without a link. */
  public readonly href = input<string>();
  /** `href` is no route of this app: a plain link with the address as it is, not a router link. */
  public readonly external = input(false, { transform: booleanAttribute });
  /** Fragment of the link address (a section of the target page); optional. */
  public readonly fragment = input<string>();
  /** Text of the link, required with `href`. */
  public readonly linkLabel = input<string>();
  /** Keeps the query string of the current URL on the link (a link to the current page). */
  public readonly preserveQuery = input(false, { transform: booleanAttribute });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    afterNextRender(() => {
      if (isDevMode() && this.href()) {
        const nested = this.host.nativeElement.querySelector(
          '.text :is(a, button, input, select, textarea, [tabindex]), .media :is(a, button, [tabindex])',
        );

        if (nested) {
          console.warn(
            'bx-tile: a linked tile must not contain an interactive element (nested link).',
            nested,
          );
        }
      }
    });
  }
}
