import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  InjectionToken,
  Renderer2,
  computed,
  effect,
  inject,
  input,
  viewChild,
  signal,
  afterNextRender,
  PLATFORM_ID,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { ConsentState } from '../cookie-notice/consent-state';
import { ExternalMedia } from '../external-media/external-media';

import { type BlockComponent, type PublicBlock, blockEmbed, blockText } from './block';
import { BUNDLED_BLOCK_SAMPLE_ASSETS } from './block-sample-assets';

/** Synthetic demos retain the frame area and video link without contacting a third-party player. */
export const EMBED_PLACEHOLDER = new InjectionToken<boolean>('EMBED_PLACEHOLDER', {
  providedIn: 'root',
  factory: () => false,
});

/**
 * The `embed` block (R-32-02, R-32-60): a video of an allowlisted provider in a sandboxed frame. The address is
 * checked against the allowlist again here, so a stored value outside it renders nothing; the frame origin must also be
 * listed in `CSP_FRAME_SRC`; while it is not (the default), the browser shows an empty frame and the link below it
 * is the way to the video. The frame has no storage access beyond its own origin, no form, popup or top navigation,
 * sends only the origin as referrer (YouTube refuses playback without one) and loads lazily.
 * The title names it for assistive technology.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ExternalMedia],
  selector: 'bx-embed-block',
  styleUrl: './embed-block.scss',
  host: { '[attr.data-variant]': 'block().variant ?? "wide"' },
  template: `@if (address()) {
    <figure>
      <div class="frame">
        @if (localSample()) {
          <video controls preload="none" [src]="address()" [attr.aria-label]="title()"></video>
        } @else if (!placeholder && allowed()) {
          <iframe
            #frame
            [title]="title()"
            sandbox="allow-scripts allow-same-origin allow-presentation"
            referrerpolicy="strict-origin-when-cross-origin"
            loading="lazy"
            allowfullscreen
          ></iframe>
        } @else if (!placeholder) {
          <bx-external-media
            [provider]="provider()"
            [interactive]="interactive()"
            (loadVideo)="oneVideo.set(consent.revision())"
            (always)="consent.save(true)"
          />
        }
      </div>
      @if (caption()) {
        <figcaption>{{ caption() }}</figcaption>
      }
      <a class="fallback" [href]="address()" rel="noopener noreferrer">{{
        (localSample() ? 'blockExamples.openVideo' : 'blockEmbed.open') | transloco: { provider: provider() }
      }}</a>
    </figure>
  }`,
})
export class EmbedBlock implements BlockComponent {
  public readonly block = input.required<PublicBlock>();
  protected readonly placeholder = inject(EMBED_PLACEHOLDER);
  protected readonly consent = inject(ConsentState);
  protected readonly oneVideo = signal<number | null>(null);
  protected readonly interactive = signal(false);
  protected readonly allowed = computed(
    () => this.consent.external() || this.oneVideo() === this.consent.revision(),
  );
  private readonly renderer = inject(Renderer2);
  private readonly frame = viewChild<ElementRef<HTMLIFrameElement>>('frame');
  protected readonly title = computed(() => blockText(this.block(), 'title'));
  protected readonly caption = computed(() => blockText(this.block(), 'caption'));
  /** The address that passed the allowlist pattern, or null. */
  protected readonly localSample = computed(
    () => this.placeholder && this.block().fields['url'] === BUNDLED_BLOCK_SAMPLE_ASSETS.film,
  );
  protected readonly address = computed(() =>
    this.localSample() ? BUNDLED_BLOCK_SAMPLE_ASSETS.film : blockEmbed(this.block(), 'url'),
  );
  protected readonly provider = computed(() =>
    this.address()?.includes('vimeo') === true ? 'Vimeo' : 'YouTube',
  );

  constructor() {
    if (isPlatformBrowser(inject(PLATFORM_ID))) {
      afterNextRender(() => this.interactive.set(true));
    }
    // Angular refuses a plain binding of an iframe address, and trusting a URL is not allowed outside rich text (a
    // guard test), so the attribute is set here, and only from the allowlist pattern of `blockEmbed`.
    effect(() => {
      const address = this.address();
      const frame = this.frame()?.nativeElement;

      // after hydration the server-rendered address is already there: setting it again would load the video twice
      if (address !== null && frame !== undefined && frame.getAttribute('src') !== address) {
        this.renderer.setAttribute(frame, 'src', address);
      }
    });
  }
}
