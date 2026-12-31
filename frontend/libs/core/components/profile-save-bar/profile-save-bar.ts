import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { Button } from '../button/button';
import { Icon } from '../icon/icon';
import { ToastClearance } from '../toast/toast-clearance';

@Component({
  selector: 'bx-profile-save-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, Icon, ToastClearance, TranslocoPipe],
  templateUrl: './profile-save-bar.html',
  styleUrl: './profile-save-bar.scss',
})
export class ProfileSaveBar {
  public readonly lastSaved = input<string>();
  public readonly label = input.required<string>();
  public readonly busy = input(false);
  public readonly blocked = input(false);
  public readonly discard = output<void>();
  public readonly save = output<Event>();
}
