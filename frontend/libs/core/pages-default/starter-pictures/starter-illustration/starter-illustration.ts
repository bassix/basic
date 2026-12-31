import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { ThemeService } from '@basic/components';

/** The files under `assets/starter` with their size in pixels; each has a light and a dark version. */
export const SIZES = {
  workshop: [1222, 530],
  foundation: [1056, 940],
  outlook: [1167, 752],
} as const;

export type IllustrationName = keyof typeof SIZES;

/**
 * An illustration of the starter presentation in the visitor's colour scheme. While the visitor follows the system
 * setting, the browser chooses the file itself, so the server can deliver the page before the scheme is known.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-starter-illustration',
  styleUrl: './starter-illustration.scss',
  templateUrl: './starter-illustration.html',
})
export class StarterIllustration {
  public readonly name = input.required<IllustrationName>();
  public readonly alt = input.required<string>();
  private readonly theme = inject(ThemeService);
  protected readonly size = computed(() => SIZES[this.name()]);
  protected readonly dark = computed(() => `/assets/starter/${this.name()}-dark.webp`);
  protected readonly system = computed(() => this.theme.choice() === 'system');
  protected readonly file = computed(() =>
    this.system()
      ? `/assets/starter/${this.name()}-light.webp`
      : `/assets/starter/${this.name()}-${this.theme.scheme()}.webp`,
  );
}
