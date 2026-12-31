import { isPlatformBrowser } from '@angular/common';
import {
  type AfterViewInit,
  afterRenderEffect,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  ErrorHandler,
  effect,
  inject,
  input,
  isDevMode,
  PLATFORM_ID,
  signal,
  untracked,
} from '@angular/core';

import { motionParts } from './motion-part';
import { type MotionPlayback } from './motion-runtime';
import { type MotionScore, motionScore } from './motion-score';
import { type MotionLook, MotionSign } from './motion-sign/motion-sign';
import { type MotionControl, MotionState } from './motion-state';

/** Public illustration boundary. The server and every safety fallback retain the authored, complete frame. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-motion',
  imports: [MotionSign],
  templateUrl: './motion.html',
  styleUrl: './motion.scss',
  host: {
    '[attr.role]': 'decorative() ? "presentation" : "group"',
    '[attr.aria-label]': 'decorative() ? null : label()',
    '[attr.data-motion-ready]': 'ready()',
    '[attr.tabindex]': 'decorative() ? null : -1',
    '[class.control-strip]': 'ownControl() && control() === "strip"',
    '[class.control-overlay]': 'showsControl() && control() === "overlay"',
    '[attr.data-motion-control-mode]': 'ownControl() ? control() : "none"',
  },
})
export class Motion implements AfterViewInit {
  public readonly score = input.required<MotionScore>();
  public readonly label = input.required<string>();
  public readonly decorative = input(false, { transform: booleanAttribute });
  /**
   * `page`: the page has one sign for all of its scenes, in the lower end corner of a scene that is in sight.
   * `overlay` and `strip` give this scene a control of its own, over its lower end corner or in a reserved strip
   * below it. `none` needs a `bx-motion-pause` on the page. A mounted `bx-motion-pause` replaces the control of every
   * scene.
   */
  public readonly control = input<MotionControl>('page');
  public readonly look = input<MotionLook>('quiet');
  protected readonly state = inject(MotionState);
  protected readonly ownControl = computed(
    () => this.state.pageControls() === 0 && this.control() !== 'none',
  );
  protected readonly showsControl = computed(
    () => this.ownControl() && this.state.controls().has(this.host),
  );
  protected readonly ready = signal(false);
  protected readonly hasTicker = computed(() =>
    Object.values(this.score()).some(entry => entry.kind === 'ticker'),
  );
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly destroy = inject(DestroyRef);
  private readonly errors = inject(ErrorHandler);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  public ngAfterViewInit(): void {
    if (!this.browser) this.parts();
  }

  constructor() {
    if (!this.browser) return;
    // When the sign goes, its focus stays with the scene, also if nothing has played yet. The exception is a sign that
    // has moved on to another scene: only a mouse leaves it behind, and a focus here would scroll the page back.
    effect(() => {
      const goneOn = this.ownControl() && this.state.hasControl(this.host);
      if (!this.showsControl() && !goneOn) this.keepFocus();
    });
    afterRenderEffect(onCleanup => {
      this.label();
      const score = motionScore(this.score());
      const control = this.control();
      const parts = this.parts();
      if (!parts.length || parts.some(part => typeof part.animate !== 'function')) return;
      let playback: MotionPlayback | undefined;
      let disposed = false;
      let wanted = false;
      let still = true;
      let pending: Promise<void> | undefined;
      const fail = (error: unknown): void => {
        playback?.destroy();
        playback = undefined;
        this.setReady(false, true);
        if (isDevMode()) {
          const entries = Object.keys(score).join(', ');
          this.errors.handleError(
            new Error(`Motion "${entries}": playback refused`, { cause: error }),
          );
        }
      };
      const update = (): void => {
        try {
          playback?.update(wanted, still);
          this.setReady(playback !== undefined && !still);
        } catch (error) {
          fail(error);
        }
      };
      const release = untracked(() =>
        this.state.register(
          this.host,
          parts.length,
          (moving, fallback) => {
            wanted = moving;
            still = fallback;
            if (playback) {
              update();
            } else if (!still && !pending) {
              pending = Promise.all([
                import('./motion-runtime'),
                this.host.ownerDocument.fonts?.ready,
              ])
                .then(([{ playMotion }]) => {
                  if (disposed || this.destroy.destroyed || still || !wanted) return;
                  playback = playMotion(this.host, parts, score);
                  update();
                })
                .catch(error => {
                  if (!disposed && !this.destroy.destroyed) fail(error);
                })
                .finally(() => {
                  pending = undefined;
                });
            }
          },
          () => {
            try {
              playback?.resize(wanted, still);
            } catch (error) {
              fail(error);
            }
          },
          control,
        ),
      );
      onCleanup(() => {
        disposed = true;
        release();
        playback?.destroy();
        this.setReady(false);
      });
    });
  }

  private parts(): Element[] {
    if (this.browser && this.control() === 'none' && this.state.pageControls() === 0) {
      if (isDevMode()) {
        this.errors.handleError(
          new Error('Motion control="none" requires a bx-motion-pause page control'),
        );
      }
      return [];
    }
    try {
      return motionParts(this.host, motionScore(this.score()), this.decorative());
    } catch (error) {
      this.errors.handleError(error);
      return [];
    }
  }

  private keepFocus(): void {
    const control = this.host.querySelector('[data-motion-control]');
    if (!control?.contains(this.host.ownerDocument.activeElement)) return;
    const target = this.decorative() ? this.host.ownerDocument.getElementById('main') : this.host;
    target?.focus();
  }

  private setReady(ready: boolean, refused = false): void {
    this.ready.set(ready);
    this.state.report(this.host, refused ? 'refused' : ready ? 'ready' : 'still');
  }
}
