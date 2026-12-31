import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Button, ConsentState } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

/** Reopens the shared notice, only on pages where cookie settings are offered. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, TranslocoPipe],
  selector: 'bx-cookie-settings-link',
  templateUrl: './cookie-settings-link.html',
})
export class CookieSettingsLink {
  protected readonly consent = inject(ConsentState);
}
