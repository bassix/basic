import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';

export type AvatarSize = 'sm' | 'md' | 'lg';

/**
 * An avatar of a person: the picture when there is one, otherwise the initials. Both are an image with the person's
 * name as its accessible name (`alt` of the picture, `aria-label` of the initials). A picture that fails to load
 * falls back to the initials.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-size]': 'size()' },
  selector: 'bx-avatar',
  styleUrl: './avatar.scss',
  templateUrl: './avatar.html',
})
export class Avatar {
  /** Full name; it names the image and gives the initials. */
  public readonly name = input.required<string>();
  /** Address of the picture; without it, or when it fails, the initials are shown. */
  public readonly src = input<string>();
  public readonly size = input<AvatarSize>('md');

  protected readonly failed = signal<string | undefined>(undefined);
  protected readonly picture = computed(() => {
    const src = this.src();

    return src !== undefined && src !== '' && src !== this.failed() ? src : undefined;
  });
  /** First letter of the first and of the last word of the name, in capitals ("Ada Lovelace" is "AL"). */
  protected readonly initials = computed(() => {
    const words = this.name().split(/\s+/).filter(Boolean);
    const letters = [words[0], words.length > 1 ? words[words.length - 1] : undefined];

    return letters
      .map(word => (word === undefined ? '' : (Array.from(word)[0] ?? '')))
      .join('')
      .toLocaleUpperCase();
  });
}
