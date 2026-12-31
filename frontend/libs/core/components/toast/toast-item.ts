import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  afterNextRender,
  inject,
  input,
  output,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { Icon } from '../icon/icon';
import { type IconName } from '../icon/icons';

import { type Toast, type ToastKind } from './toast-service';

const ICONS: Readonly<Record<ToastKind, IconName>> = {
  info: 'info',
  success: 'check_circle',
  warning: 'warning',
  error: 'error',
};

/**
 * One toast: the kind as an icon, a color and a word, the message, and a dismiss button. The timer to the automatic
 * dismissal stops while the pointer is on the toast (in the toast region: on its button, as other clicks go through)
 * or focus is inside it, and starts again with the remaining time.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-kind]': 'toast().kind',
    '(mouseenter)': 'hold("pointer", true)',
    '(mouseleave)': 'hold("pointer", false)',
    '(focusin)': 'hold("focus", true)',
    '(focusout)': 'hold("focus", false)',
  },
  imports: [Icon, TranslocoPipe],
  selector: 'bx-toast',
  styleUrl: './toast-item.scss',
  templateUrl: './toast-item.html',
})
export class ToastItem {
  public readonly toast = input.required<Toast>();
  public readonly dismissed = output<void>();

  protected readonly icons = ICONS;

  private remaining = 0;
  private startedAt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly held = new Set<'pointer' | 'focus'>();

  constructor() {
    // timers belong to the browser: a server-rendered page never shows a toast
    afterNextRender(() => {
      this.remaining = this.toast().duration;
      this.start();
    });
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  protected act(): void {
    void this.toast().action?.run();
    this.dismissed.emit();
  }

  protected hold(source: 'pointer' | 'focus', on: boolean): void {
    if (on) {
      this.held.add(source);
      this.pause();
    } else {
      this.held.delete(source);

      if (this.held.size === 0) {
        this.start();
      }
    }
  }

  private start(): void {
    if (this.remaining <= 0 || this.timer !== undefined) {
      return;
    }

    this.startedAt = Date.now();
    this.timer = setTimeout(() => this.dismissed.emit(), this.remaining);
  }

  private pause(): void {
    if (this.timer !== undefined) {
      this.remaining -= Date.now() - this.startedAt;
      this.stop();
    }
  }

  private stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
