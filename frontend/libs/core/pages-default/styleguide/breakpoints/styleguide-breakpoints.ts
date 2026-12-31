import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { injectNumberFormat } from '../locale';
import { StyleguideSection } from '../section/styleguide-section';
import { STYLEGUIDE_DATA } from '../styleguide-data';

const { breakpoints, layout } = STYLEGUIDE_DATA;

/** Basics: the breakpoints and the measures of the page frame, from design/tokens.json. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideSection, TranslocoPipe],
  selector: 'bx-styleguide-breakpoints',
  styleUrls: ['../styleguide-table.scss', './styleguide-breakpoints.scss'],
  templateUrl: './styleguide-breakpoints.html',
})
export class StyleguideBreakpoints {
  protected readonly points = Object.entries(breakpoints).map(([name, px]) => ({ name, px }));
  protected readonly number = injectNumberFormat();
  /** The frame measures: the token, the key of its meaning and its value in the language. */
  protected readonly measures = computed(() => {
    const n = this.number;

    return [
      { token: 'headerHeight', value: `${n(layout.headerHeight)} px` },
      { token: 'logoHeight', value: `${n(layout.logoHeight)} px` },
      { token: 'gutter', value: `${n(layout.gutter.min)}–${n(layout.gutter.max)} px` },
      { token: 'contentMaxWidth', value: `${n(layout.contentMaxWidth)} px` },
      { token: 'contentMaxWidthLarge', value: `${n(layout.contentMaxWidthLarge)} px` },
      { token: 'readingMeasure', value: `${n(layout.readingMeasure)} ch` },
      {
        token: 'scale',
        value: `${n(layout.scale.from)}–${n(layout.scale.to)} px, ${n(layout.scale.max)} %`,
      },
    ];
  });
  protected readonly code = `.sidebar {
  @apply hidden lg:block; /* from the breakpoint lg (1024 px) on */
}

/* the page frame reads the measures: */
grid-template-columns: [full-start] minmax(var(--bx-layout-gutter), 1fr) [content-start] ...`;
}
