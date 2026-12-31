import { ChangeDetectionStrategy, Component } from '@angular/core';
import { PageFrame } from '@basic/templates';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';

/** The columns of the page frame, from the widest to the narrowest. */
export const FRAME_COLUMNS = ['full', 'content', 'reading'] as const;

/**
 * Templates: the page frame of the website (`bx-page-frame`) with its three columns. The example is the template
 * itself, so its gutter and its columns are the real ones at the width of this example.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageFrame, StyleguideNotes, StyleguideSection, TranslocoPipe],
  selector: 'bx-styleguide-page-frame',
  styleUrl: './styleguide-page-frame.scss',
  templateUrl: './styleguide-page-frame.html',
})
export class StyleguidePageFrame {
  protected readonly columns = FRAME_COLUMNS;
  protected readonly notes = ['edges', 'columns', 'wide'].map(
    key => `styleguide.pageFrame.notes.${key}`,
  );
  protected readonly code = `<bx-page-frame>
  <bx-public-header />   <!-- every child lands in the content column -->
  <main>...</main>
  <bx-public-footer />
</bx-page-frame>

/* a page that needs another column passes the grid on to its children */
:host { @apply frame-full frame-subgrid; }
.banner { @apply frame-full; }
.text { @apply frame-reading; }`;
}
