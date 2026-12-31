import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { PageAnchor } from '@basic/components';
import { formatDate } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { injectLocale } from '../locale';
import { StyleguideSection } from '../section/styleguide-section';
import { STYLEGUIDE_DATA } from '../styleguide-data';

const SAMPLE_DATE = new Date(Date.UTC(2026, 9, 26));

/** Basics: the text elements of R-22-02, styled from the type scale. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideSection, TranslocoPipe],
  selector: 'bx-styleguide-typography',
  styleUrl: './styleguide-typography.scss',
  templateUrl: './styleguide-typography.html',
})
export class StyleguideTypography {
  protected readonly smoothing = STYLEGUIDE_DATA.typography?.smoothing ?? 'auto';
  protected readonly anchors = inject(PageAnchor);
  protected readonly locale = injectLocale();
  protected readonly date = computed(() =>
    formatDate(SAMPLE_DATE, this.locale(), {
      day: '2-digit',
      month: '2-digit',
      timeZone: 'UTC',
      year: 'numeric',
    }),
  );
  protected readonly textCode = `<h2>Heading</h2>
<p class="lead">Lead paragraph</p>
<p>Text with <strong>importance</strong>, <em>emphasis</em> and <kbd>Ctrl</kbd> + <kbd>K</kbd>.</p>
<blockquote><p>Quote</p><footer><cite>Source</cite></footer></blockquote>
<time datetime="2026-10-26">26.10.2026</time>`;
}
