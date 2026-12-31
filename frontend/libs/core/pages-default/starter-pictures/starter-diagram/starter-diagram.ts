import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { arrangements, type DiagramName, draw } from '../scenes';
import type { Labels } from '../sketch';

/**
 * One diagram of the starter presentation, drawn from its labels: boxes, lines and text in the colours of the theme.
 * It holds one arrangement per width, down to a single column for a phone. Its own width in relation to the text size
 * decides which one shows, so 200 % text gets a narrower arrangement with larger labels. The content of the picture,
 * `alt`, opens as a list of its sentences below the caption: on a phone the labels cannot grow with the text. The
 * picture itself is hidden from a screen reader, so nobody hears the content twice.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  selector: 'bx-starter-diagram',
  styleUrl: './starter-diagram.scss',
  templateUrl: './starter-diagram.html',
})
export class StarterDiagram {
  public readonly name = input.required<DiagramName>();
  public readonly labels = input.required<Labels>();
  public readonly alt = input.required<string>();
  public readonly caption = input.required<string>();
  protected readonly lines = computed(() => this.alt().split(/(?<=[.!?])\s+/));
  protected readonly scenes = computed(() =>
    arrangements(this.name()).map(arrangement => ({
      arrangement,
      ...draw(this.name(), this.labels(), arrangement),
    })),
  );
}
