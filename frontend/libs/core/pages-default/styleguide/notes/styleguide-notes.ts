import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * The short list "Keyboard and screen reader" of a component section (R-93-23): how the component is operated and
 * what a screen reader announces. Pass the Transloco keys of the list items.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  selector: 'bx-styleguide-notes',
  styleUrl: './styleguide-notes.scss',
  templateUrl: './styleguide-notes.html',
})
export class StyleguideNotes {
  /** Keys of the list items, in the order of the list. */
  public readonly keys = input.required<readonly string[]>();
}
