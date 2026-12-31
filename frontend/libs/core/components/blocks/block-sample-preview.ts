import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { type Locale } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { Alert } from '../alert/alert';
import { Button } from '../button/button';
import { Skeleton } from '../skeleton/skeleton';

import { BlockPreviewFrame } from './block-preview-frame';
import { BlockRegistry } from './block-registry';
import { type BlockSample } from './block-samples';
import { type BlockRenderState, Blocks } from './blocks';
import { EMBED_PLACEHOLDER } from './embed-block';

/** Loading and media failures stay inside the synthetic preview, independent of editor feedback. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-block-sample-preview',
  imports: [Alert, Button, Skeleton, Blocks, BlockPreviewFrame, TranslocoPipe],
  providers: [{ provide: EMBED_PLACEHOLDER, useValue: true }],
  styleUrl: './block-sample-preview.scss',
  template: `<section role="region" [attr.aria-label]="sample().titleKey | transloco" [attr.aria-busy]="state() === 'loading'">
    @if (failed()) {
      <bx-alert tone="error">{{ 'blockExamples.failure' | transloco }}</bx-alert>
      <bx-button variant="secondary" (click)="retry()">{{ 'media.retry' | transloco }}</bx-button>
    } @else if (loading()) {
      <bx-skeleton [lines]="3" />
    }
    <div class="preview" [hidden]="failed() || loading()" [attr.lang]="locale()">
      @for (mount of mounts(); track mount) {
        <bx-block-preview-frame width="available"><bx-blocks [blocks]="[sample().block]" (stateChange)="state.set($event)" /></bx-block-preview-frame>
      }
    </div>
    @if (sample().type === 'embed') { <p class="note">{{ 'blockExamples.embedNote' | transloco }}</p> }
  </section>`,
})
export class BlockSamplePreview {
  public readonly sample = input.required<BlockSample>();
  public readonly locale = input.required<Locale>();
  private readonly registry = inject(BlockRegistry);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly attempt = signal(0);
  private readonly mediaFailed = linkedSignal(() => {
    this.sample();
    return false;
  });
  protected readonly state = linkedSignal<BlockRenderState>(() => {
    return this.registry.component(this.sample().type) === null ? 'loading' : 'ready';
  });
  private readonly mounted = signal(false);
  protected readonly loading = computed(() => this.mounted() && this.state() === 'loading');
  protected readonly failed = computed(
    () => !this.sample().available || this.mediaFailed() || this.state() === 'failed',
  );
  protected readonly mounts = computed(() => [this.attempt()]);

  constructor() {
    // Keep the first client structure identical to SSR. Blocks owns the lazy renderer's atomic DOM claim.
    afterNextRender(() => this.mounted.set(true));
    afterRenderEffect(onCleanup => {
      const sample = this.sample();
      this.state();
      const error = (event: Event): void => {
        if (event.target instanceof HTMLImageElement && this.sample() === sample)
          this.mediaFailed.set(true);
      };
      const host = this.element.nativeElement;
      host.addEventListener('error', error, true);
      if (
        Array.from(host.querySelectorAll('img')).some(
          image => image.complete && image.naturalWidth === 0,
        )
      ) {
        this.mediaFailed.set(true);
      }
      onCleanup(() => host.removeEventListener('error', error, true));
    });
  }

  protected retry(): void {
    this.mediaFailed.set(false);
    this.state.set(this.registry.component(this.sample().type) === null ? 'loading' : 'ready');
    this.attempt.update(value => value + 1);
  }
}
