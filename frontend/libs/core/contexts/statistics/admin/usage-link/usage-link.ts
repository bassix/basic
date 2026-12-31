import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

/** A link in the look of a small secondary button: it opens a page, so it is a link and not a button. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe],
  selector: 'bx-usage-link',
  styleUrl: './usage-link.scss',
  templateUrl: './usage-link.html',
})
export class UsageLink {
  /** Text of the link. */
  public readonly text = input.required<string>();
  /** Address of an admin page. */
  public readonly route = input<string>();
  /** Address of the website, opened in a new tab. */
  public readonly href = input<string>();
}
