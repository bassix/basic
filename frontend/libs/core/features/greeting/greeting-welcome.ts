import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { IconButton } from '@basic/components';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { GreetingService } from './greeting-service';

// Widths in em of the heading face at weight 800, rounded up; what is not listed is a lowercase 0.6 or a capital 0.75
const NARROW = new Set("iIjl.,:;!|' ");
const MEDIUM = new Set('tfrJ1');
const WIDE = new Set('mwMW@%');

/**
 * A safe estimate of the width of a name in em, so the stylesheet can shrink a long or wide name until it fits the
 * line (R-21-11) without measuring: a row of capital W is about three times as wide as a row of i. Errs on the wide
 * side.
 */
export function nameWidth(name: string): number {
  let width = 0;

  for (const letter of name) {
    if (NARROW.has(letter) || letter === '\u00a0') {
      width += 0.32;
    } else if (MEDIUM.has(letter)) {
      width += 0.45;
    } else if (WIDE.has(letter)) {
      width += 1.05;
    } else {
      width += letter === letter.toUpperCase() && letter !== letter.toLowerCase() ? 0.8 : 0.66;
    }
  }

  return Math.max(width, 1);
}

/**
 * The welcome section of the home page, below the brand banner: "Hello," and a name from the API on one line, the
 * button for another name and the subline (R-21-41, R-21-42). The texts and the buttons
 * live here; the letter animation and the one-line fit are `.bx-welcome-*` in styles.scss (keyframes cannot live in a
 * component stylesheet, R-93-10).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconButton, TranslocoPipe],
  selector: 'bx-greeting-welcome',
  styleUrl: './greeting-welcome.scss',
  templateUrl: './greeting-welcome.html',
})
export class GreetingWelcome {
  protected readonly greeting = inject(GreetingService);
  /** One entry per code point (a space stays visible), so the letters can appear one after the other. */
  protected readonly letters = computed(() => {
    const name = this.greeting.name() ?? '';

    // the id carries the name, so another name builds new elements and the letters appear again
    return Array.from(name).map((letter, index) => ({
      id: `${name}:${index}`,
      char: letter === ' ' ? '\u00a0' : letter,
    }));
  });
  private readonly transloco = inject(TranslocoService);
  protected readonly hello = toSignal(this.transloco.selectTranslate('home.hero.hello'), {
    initialValue: this.transloco.translate('home.hero.hello'),
  });
  /** The estimated width of the whole line in em ("Hello," and the name), for the one-line fit of the stylesheet. */
  protected readonly width = computed(() =>
    nameWidth(`${this.hello()} ${this.greeting.name() ?? ''}`),
  );
}
