import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, model, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { Button } from '../button/button';
import { Switch } from '../switch/switch';

/** Non-modal consent region. Its caller owns persistence; examples and server HTML never write a choice. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-cookie-notice',
  imports: [Button, Switch, TranslocoPipe],
  templateUrl: './cookie-notice.html',
  styleUrl: './cookie-notice.scss',
})
export class CookieNotice {
  public readonly text = input('');
  public readonly privacy = input.required<string>();
  public readonly interactive = input(false);
  /** Static examples share the style guide's named region, avoiding duplicate landmarks. */
  public readonly example = input(false);
  public readonly choosing = model(false);
  public readonly external = model(false);
  public readonly choice = output<boolean>();

  private readonly document = inject(DOCUMENT);

  protected reload(): void {
    this.document.location.reload();
  }
}
