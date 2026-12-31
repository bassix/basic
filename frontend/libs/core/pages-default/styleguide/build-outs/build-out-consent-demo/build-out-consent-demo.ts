import { ChangeDetectionStrategy, Component, signal, afterNextRender } from '@angular/core';
import { Button, CookieNotice, ExternalMedia } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';
/** Contained example: data and changes belong only to this preview. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Button, CookieNotice, ExternalMedia],
  selector: 'bx-build-out-consent-demo',
  templateUrl: './build-out-consent-demo.html',
  styleUrl: './build-out-consent-demo.scss',
})
export class BuildOutConsentDemo {
  protected readonly interactive = signal(false);
  protected readonly permitted = signal(false);
  protected readonly choosing = signal(false);
  protected readonly external = signal(false);
  constructor() {
    afterNextRender(() => this.interactive.set(true));
  }
  protected choose(value: boolean): void {
    this.permitted.set(value);
    this.external.set(value);
    this.choosing.set(false);
  }
  protected reset(): void {
    this.choose(false);
  }
}
