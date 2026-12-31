import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Directive,
  ElementRef,
  type OnChanges,
  type OnDestroy,
  PLATFORM_ID,
  inject,
  input,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { MailFrame } from '../mail-frame/mail-frame';

const MIN_HEIGHT = 160;

/**
 * Fits the height of a mail frame to its rendered mail. The visible frame keeps its empty `sandbox` (no same-origin
 * access), so the mail is rendered once more in an invisible probe frame that has no script and may be read, and the
 * probe is removed after the measurement. Until then the frame keeps its default height.
 */
@Directive({ selector: 'iframe[bxMailFit]' })
export class MailFit implements OnChanges, OnDestroy {
  /** The tallest the frame may become; a longer mail scrolls inside it. */
  public readonly bxMailFit = input.required<number>();
  /** The mail the frame shows: a new mail (a language switch) is measured again. */
  public readonly layout = input<'pair' | 'stack'>('pair');
  public readonly html = input.required<string>();
  public readonly scheme = input<'light' | 'dark'>();
  public readonly width = input<'narrow' | 'wide'>();

  private readonly frame = inject<ElementRef<HTMLIFrameElement>>(ElementRef).nativeElement;
  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  private probe: HTMLIFrameElement | null = null;
  private observer: ResizeObserver | null = null;
  private measuredWidth = 0;

  public ngOnChanges(): void {
    if (this.browser && !this.observer && typeof ResizeObserver !== 'undefined') {
      // The width is only known after layout: a frame in a closed dialog, or one whose column changes (phone and
      // desktop width), is measured again when its width changes.
      this.observer = new ResizeObserver(() => {
        if (this.frame.clientWidth > 0 && this.frame.clientWidth !== this.measuredWidth)
          this.measure();
      });
      this.observer.observe(this.frame);
    }
    this.measure();
  }

  private measure(): void {
    this.removeProbe();
    this.measuredWidth = this.frame.clientWidth;
    const srcdoc = this.frame.getAttribute('srcdoc');
    const parent = this.frame.parentElement;
    if (!this.browser || srcdoc === null || parent === null) return;

    const probe = this.document.createElement('iframe');
    // Never add `allow-scripts` here: `allow-same-origin` together with scripts would let the mail escape the sandbox.
    probe.setAttribute('sandbox', 'allow-same-origin');
    probe.setAttribute('aria-hidden', 'true');
    probe.tabIndex = -1;
    probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;border:0;height:1px;width:${this.frame.clientWidth || 600}px`;
    probe.addEventListener(
      'load',
      () => {
        const height = probe.contentDocument?.documentElement.scrollHeight ?? 0;
        this.removeProbe();
        if (height > 0) {
          this.frame.height = String(Math.min(this.bxMailFit(), Math.max(MIN_HEIGHT, height + 2)));
        }
      },
      { once: true },
    );
    probe.srcdoc = srcdoc;
    this.probe = probe;
    parent.append(probe);
  }

  public ngOnDestroy(): void {
    this.observer?.disconnect();
    this.removeProbe();
  }

  private removeProbe(): void {
    this.probe?.remove();
    this.probe = null;
  }
}

/** Presents the HTML and plain-text forms of one server-rendered message without fetching either form. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-layout]': 'layout()',
    '[attr.data-size]': 'size()',
    '[attr.data-width]': 'width()',
  },
  imports: [MailFrame, MailFit, TranslocoPipe],
  selector: 'bx-mail-preview',
  styleUrl: './mail-preview.scss',
  templateUrl: './mail-preview.html',
})
export class MailPreview {
  public readonly layout = input<'pair' | 'stack'>('pair');
  public readonly html = input.required<string>();
  public readonly text = input.required<string>();
  public readonly htmlHeading = input.required<string>();
  public readonly textHeading = input.required<string>();
  public readonly frameTitle = input('');
  /** The HTML frame fits its mail: pages up to 1600 px; a dialog up to 512 px with a bounded text pane. */
  public readonly size = input<'page' | 'dialog'>('page');
  public readonly scheme = input<'light' | 'dark'>();
  public readonly width = input<'narrow' | 'wide'>();
  public readonly inbox = input<{ readonly subject: string; readonly previewText: string }>();
}
