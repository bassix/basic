import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * Frame of every style guide section (R-22-14): heading, one line "When to use", the example (projected content), an
 * optional note and the code in a collapsible `details`. Every later catalogue package puts its entry into this frame.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  selector: 'bx-styleguide-section',
  styleUrl: './styleguide-section.scss',
  templateUrl: './styleguide-section.html',
})
export class StyleguideSection {
  /** Id of the section and target of the anchor link. */
  public readonly anchor = input.required<string>();
  /** Translation key of the heading. */
  public readonly titleKey = input.required<string>();
  /** Translation key of the "When to use" line. */
  public readonly whenKey = input.required<string>();
  /**
   * Translation key of a note after the example (a limit, a fallback), at the width of the section.
   */
  public readonly noteKey = input<string>();
  /** Code of the example, shown in a `pre` inside `details`; omit for a section without code. */
  public readonly code = input<string>();
}
