import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  input,
} from '@angular/core';

import { type MotionLook, MotionSign } from '../motion/motion-sign/motion-sign';
import { MotionState } from '../motion/motion-state';

/**
 * The pause sign of the page at a place the page chooses, such as beside a heading or in a toolbar; the scenes then
 * show none. Without it the first scene that moves carries the sign.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-motion-pause',
  imports: [MotionSign],
  templateUrl: './motion-pause.html',
  styleUrl: './motion-pause.scss',
  host: { tabindex: '-1', '[attr.data-look]': 'look()' },
})
export class MotionPause {
  public readonly look = input<MotionLook>('quiet');
  protected readonly state = inject(MotionState);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly document = inject(DOCUMENT);

  constructor() {
    inject(DestroyRef).onDestroy(this.state.registerPageControl());
    effect(() => {
      if (!this.state.available() && this.host.contains(this.document.activeElement)) {
        this.host.focus();
      }
    });
  }
}
