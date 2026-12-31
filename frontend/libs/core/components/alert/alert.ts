import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  PLATFORM_ID,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { Icon } from '../icon/icon';
import { type IconName } from '../icon/icons';

export type AlertTone = 'info' | 'success' | 'warning' | 'error';

const ICONS: Readonly<Record<AlertTone, IconName>> = {
  info: 'info',
  success: 'check_circle',
  warning: 'warning',
  error: 'error',
};

/**
 * An alert or banner (put it at the top of the page for a banner): tone, icon, a title and the message. The tone is
 * always text (the title, or the name of the tone) and an icon, never only a color.
 * Live region: `info` and `success` are polite (`role="status"`, read when the reader is idle); `warning` and `error`
 * are assertive (`role="alert"`, read at once). `live` overrides that for a message that is expected and not urgent,
 * such as the 429 notice. A live region is read when it appears or changes after the page has loaded; an alert that is
 * already there at page load is read as part of the page.
 * A polite region that appears together with its text is often not announced, because a screen reader only watches
 * regions that existed before their text changed. So an alert that is created in the browser without content (a
 * message shown in reaction to an action) first renders its `role="status"` region empty and puts icon, title and
 * message into it in the next frame. An alert that the server rendered (it keeps its content when hydrated) and every
 * `role="alert"` render at once.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-tone]': 'tone()' },
  imports: [Icon, TranslocoPipe],
  selector: 'bx-alert',
  styleUrl: './alert.scss',
  templateUrl: './alert.html',
})
export class Alert {
  public readonly tone = input<AlertTone>('info');
  /** Title of the alert; without it the name of the tone ("Warning") is the title. */
  public readonly heading = input<string>();
  /** Urgency of the announcement; the default follows the tone (see above). */
  public readonly live = input<'polite' | 'assertive'>();

  /** False while a late polite alert shows its still empty region; see the description of the component. */
  protected readonly filled = signal(true);

  protected readonly icon = computed(() => ICONS[this.tone()]);
  protected readonly role = computed(() => {
    const tone = this.tone();
    const live = this.live() ?? (tone === 'warning' || tone === 'error' ? 'assertive' : 'polite');

    return live === 'assertive' ? 'alert' : 'status';
  });

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

    // An alert that already has its content in the host was rendered by the server: hydration keeps it as it is. Only
    // an alert that is created empty in the browser is a message that appears later.
    if (isPlatformBrowser(inject(PLATFORM_ID)) && host.childElementCount === 0) {
      this.filled.set(false);
      // one frame later, so the region has been in the page (and in the accessibility tree) before its text arrives
      afterNextRender(() => requestAnimationFrame(() => this.filled.set(true)));
    }
  }
}
