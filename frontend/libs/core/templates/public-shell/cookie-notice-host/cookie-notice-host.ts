import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  afterEveryRender,
  computed,
  inject,
  input,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { ConsentState, CookieNotice } from '@basic/components';
import { type Locale, pageSegments } from '@basic/i18n';

import { PageFrame } from '../../page-frame/page-frame';

/** Reserves the notice's height below the footer. Never takes focus on appearance. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-cookie-notice-host',
  imports: [CookieNotice, PageFrame],
  templateUrl: './cookie-notice-host.html',
  styleUrl: './cookie-notice-host.scss',
  host: {
    '[class.visible]': 'consent.visible()',
    '[class.enhanced]': 'interactive()',
    '[style.--bx-consent-safe-bottom]': '"env(safe-area-inset-bottom)"',
    '[style.--bx-consent-safe-left]': '"env(safe-area-inset-left)"',
    '[style.--bx-consent-safe-right]': '"env(safe-area-inset-right)"',
    '[style.--bx-consent-max-height]': '"50dvh"',
    '[style.--bx-consent-height]': 'height()',
  },
})
export class CookieNoticeHost {
  public readonly locale = input.required<Locale>();
  protected readonly consent = inject(ConsentState);
  protected readonly interactive = signal(false);
  protected readonly height = signal('50dvh');
  protected readonly privacy = computed(
    () => `/${this.locale()}/${pageSegments('privacy', this.locale()).join('/')}`,
  );
  private readonly document = inject(DOCUMENT);
  private opener: HTMLElement | null = null;

  constructor() {
    const document = this.document;
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroy = inject(DestroyRef);
    if (!isPlatformBrowser(inject(PLATFORM_ID))) return;
    const rememberFocus = (): void => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== document.body && !host.contains(active)) {
        this.opener = active;
      }
    };
    const clearFocus = (): void => {
      const active = document.activeElement;
      const notice = host.querySelector('bx-page-frame');
      if (!this.consent.visible() || !notice || !active) return;
      const needsClearance = active !== document.body && !host.contains(active);
      if (!needsClearance) return;
      const rect = active.getBoundingClientRect();
      const top = notice.getBoundingClientRect().top;
      // An element taller than the free area (the skip link's target `#main`) cannot be cleared:
      // its start stays visible.
      if (rect.height > top) return;
      const overlap = rect.bottom - top;
      if (overlap > 0) document.defaultView?.scrollBy({ top: overlap, behavior: 'instant' });
    };
    let observed: Element | null = null;
    const measure = (): void => {
      if (!this.interactive()) return;
      const frame = host.querySelector('bx-page-frame');
      if (!frame) return;
      const height = frame.getBoundingClientRect().height;
      const reservation = host.getBoundingClientRect();
      const belowViewport = reservation.top >= (document.defaultView?.innerHeight ?? Infinity);
      // Shrinking a visible reservation can clamp scrolling and move the footer at the document end.
      if (height >= reservation.height || belowViewport) this.height.set(`${height}px`);
      if (frame !== observed) {
        observer?.disconnect();
        observer?.observe(frame);
        observed = frame;
      }
    };
    const observer = document.defaultView?.ResizeObserver
      ? new document.defaultView.ResizeObserver(measure)
      : null;
    const onFocus = (): void => {
      rememberFocus();
      clearFocus();
    };
    afterEveryRender(() => {
      measure();
      clearFocus();
    });
    afterNextRender(() => {
      rememberFocus();
      this.interactive.set(true);
      document.addEventListener('focusin', onFocus);
      document.defaultView?.addEventListener('resize', measure);
      destroy.onDestroy(() => {
        observer?.disconnect();
        document.removeEventListener('focusin', onFocus);
        document.defaultView?.removeEventListener('resize', measure);
      });
    });
  }

  protected save(external: boolean): void {
    this.consent.save(external);
    const target = this.opener?.isConnected ? this.opener : this.document.getElementById('main');
    target?.focus({ preventScroll: true });
    this.opener = null;
  }
}
