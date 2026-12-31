import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  booleanAttribute,
  computed,
  input,
  signal,
  viewChild,
} from '@angular/core';

import { Breadcrumbs, type BreadcrumbItem } from '../breadcrumbs/breadcrumbs';

/**
 * The head of a content page (managed Page, Group overview, post): breadcrumb, the one `h1`, an optional line of
 * metadata (a `time` element) and the lead, in the centred reading column. A hero image is projected with the
 * `hero` attribute; it breaks out of the column to the wide measure. A soft glow behind the head fades out downwards
 * by a mask, so the band has no edge behind the image. With `tone` set to `dark` the head sits on the dark band
 * (roles `band-dark` and `on-band-dark*`): an `eyebrow` line above the heading (the `eyebrow` attribute),
 * the shared `data-surface="band-dark"` contract also gives projected metadata and controls the on-band roles.
 * The trail sits on the band and the glow is off. The default output is unchanged.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-tone]': "tone() === 'default' ? null : tone()",
    '[attr.data-surface]': "tone() === 'default' ? null : 'band-dark'",
    '[attr.data-align]': "align() === 'content' ? 'content' : null",
    '[attr.data-media]': "media() === 'beside' ? 'beside' : null",
    '[attr.data-media-breakpoint]': "mediaBreakpoint() === 'lg' ? 'lg' : null",
    '[attr.data-media-span]': "media() === 'beside' && mediaSpan() !== 6 ? mediaSpan() : null",
    '[attr.data-media-stacked]': "mediaStackedHeightEffective() === 'compact' ? 'compact' : null",
    '[attr.data-media-frame]': "mediaFrame() === 'rounded' ? 'rounded' : null",
    '[attr.data-lead]': "leadStyle() === 'regular' ? 'regular' : null",
    '[attr.data-measure]': "articleMeasure() ? '' : null",
    '[attr.data-date-style]': "dateStyle() === 'mono-accent' ? 'mono-accent' : null",
    '[attr.data-eyebrow-tone]': "eyebrowTone() === 'default' ? null : eyebrowTone()",
  },
  imports: [Breadcrumbs],
  selector: 'bx-page-head',
  styleUrls: ['./page-head.scss', './page-head-tone.scss', './page-head-media.scss'],
  templateUrl: './page-head.html',
})
export class PageHead {
  public readonly heading = input.required<string>();
  /** Level of the heading: 1 on a page; an example inside another page (the style guide) passes a lower one. */
  public readonly level = input<1 | 2 | 3 | 4>(1);
  public readonly lead = input('');
  /** A blog or news article keeps the reading measure of its lead; everywhere else the lead fills its column. */
  public readonly articleMeasure = input(false, { transform: booleanAttribute });
  /** `dark` puts the head on the dark band of the surface roles; `default` is the starter look. */
  public readonly tone = input<'default' | 'dark' | 'dark-gradient'>('default');
  /** `content` aligns the text with the wide content edge (the hero and cards below) instead of the reading column. */
  public readonly align = input<'column' | 'content'>('column');
  /** `beside` puts the hero picture next to the text from 768 px (below it on a narrow screen). */
  public readonly media = input<'below' | 'beside'>('below');
  /** The columns of 12 the picture takes when it sits `beside` the text (default 6, half the width). */
  public readonly mediaBreakpoint = input<'md' | 'lg'>('md');
  public readonly mediaSpan = input<4 | 5 | 6>(6);
  /**
   * `compact` caps a stacked picture of the hero slot (below the text, or beside it below the breakpoint) at the
   * token `layout.pageHeadMediaStackedMaxHeight`, complete and uncropped; beside the text it keeps its ratio.
   */
  public readonly mediaStackedHeight = input<'default' | 'compact'>('default');
  /** `rounded` frames the visible picture with the large radius and medium shadow; `none` (default) draws no frame. */
  public readonly mediaFrame = input<'none' | 'rounded'>('none');
  /** `regular` sets the lead in the regular-weight `text-lead` style instead of the body style. */
  public readonly leadStyle = input<'default' | 'regular'>('default');
  public readonly dateStyle = input<'default' | 'mono-accent'>('default');
  public readonly eyebrowTone = input<'default' | 'primary' | 'secondary'>('default');
  /** Projects the `actions` slot (buttons of the page) under the lead; without it the slot is not rendered. */
  public readonly actions = input(false, { transform: booleanAttribute });
  /** The steps from the start; the trail shows from two steps up. */
  public readonly breadcrumbs = input<readonly BreadcrumbItem[]>([]);
  /** Accessible name of the breadcrumb landmark. */
  public readonly breadcrumbLabel = input('');
  public readonly breadcrumbDensity = input<'default' | 'compact'>('default');
  /** `muted` quiets the ancestor links of the trail (colour, underline, weight); size follows the density. */
  public readonly breadcrumbTone = input<'default' | 'muted'>('default');
  /** The `h1` can take the focus by script (a result page that announces itself): `tabindex="-1"`, not a Tab stop. */
  public readonly focusable = input(false, { transform: booleanAttribute });
  /** A live region for the lead, such as `status` for the confirmation of a sent form. */
  public readonly leadRole = input<'status' | null>(null);

  /** Set by a `bx-blog-teaser` in the slot that still uses its deprecated `stackedHeight` input. */
  public readonly legacyStackedHeight = signal<'default' | 'compact'>('default');
  protected readonly mediaStackedHeightEffective = computed(() =>
    this.mediaStackedHeight() === 'compact' ? 'compact' : this.legacyStackedHeight(),
  );

  private readonly title = viewChild<ElementRef<HTMLElement>>('title');

  /** Moves the focus to the `h1` when `focusable` is set. */
  public focus(): void {
    this.title()?.nativeElement.focus();
  }
}
