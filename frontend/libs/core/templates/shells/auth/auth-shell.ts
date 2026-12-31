import { ChangeDetectionStrategy, Component, booleanAttribute, input } from '@angular/core';

/**
 * Auth and wizard shell (R-93-22) for login, invitation and setup: a centered card on the page background, in the
 * display scale of the website and the same color roles. It has no form, route or data: the app projects them.
 *
 * Slots: `[brand]` (above the card), `[heading]` (the first thing in the card; the app uses an `h1`, a page that shows
 * the shell as an example uses a lower level), the default slot (the body: the form or the text), and `[links]`
 * (below the card: help, privacy, a language switch). `page` makes the shell the whole screen of an app page (the
 * admin sign-in) with its own page gutters. The default fits inside the website frame.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-page]': "page() ? '' : null",
  },
  selector: 'bx-auth-shell',
  styleUrl: './auth-shell.scss',
  templateUrl: './auth-shell.html',
})
export class AuthShell {
  public readonly page = input(false, { transform: booleanAttribute });
}
