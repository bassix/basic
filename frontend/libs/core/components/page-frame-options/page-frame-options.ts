import { InjectionToken, type Type, inject } from '@angular/core';
import { localizeSegments } from '@basic/i18n';

export type PublicFrameType = 'page' | 'post' | 'listing' | 'topic' | 'legal' | 'not-found';

/** One policy for every renderer; a missing option preserves its existing contact box. */
export function showsClosing(closing: ClosingBand | undefined, type: PublicFrameType): boolean {
  return closing !== undefined && (closing.on === undefined || closing.on.includes(type));
}

/**
 * Default actions lead to Contact. Project components and links to other pages remain independent.
 */
export function closingAvailable(
  closing: ClosingBand | undefined,
  contactActive: boolean,
): boolean {
  return (
    contactActive ||
    closing?.component !== undefined ||
    (closing?.action !== undefined &&
      localizeSegments(closing.action.path.split('/'), 'en')[0] !== 'contact')
  );
}

/** An action of the closing band: the key of its label, a path below the language prefix and optional query values. */
export interface ClosingBandAction {
  readonly labelKey: string;
  /** Path without the language prefix, like a navigation link (`contact`); it is localized for the active language. */
  readonly path: string;
  readonly query?: Readonly<Record<string, string>>;
  /** A trailing icon of the action (a name of `bx-icon`, such as `arrow_forward`); decorative. */
  readonly icon?: string;
}

/** The closing band of a content page (it replaces the contact box); wording comes from the project translations. */
export interface ClosingBand {
  /** Page types that show the configured band; omitted means every framed public type except contact. */
  readonly on?: readonly PublicFrameType[];
  /** Also names the section when a project component replaces the default body. */
  readonly titleKey: string;
  /** Standalone project component with no required inputs, inside the existing closing band and content frame. */
  readonly component?: Type<unknown>;
  /** `none` removes the section's block padding so the project component owns it; omitted keeps `default`. */
  readonly padding?: 'default' | 'none';
  readonly textKey?: string;
  /** A second line of text under the first (a translation key). */
  readonly secondLineKey?: string;
  readonly layout?: 'split' | 'stacked';
  readonly secondLineStyle?: 'plain' | 'accent' | 'accent-tilted';
  /** The language of the second line when it differs from the page (a BCP 47 tag such as `en`); sets `lang` on it. */
  readonly secondLineLang?: string;
  /**
   * The share of the accent second line (the claim) from lg: `3` or `4` of 12 parts of the band, the statement takes
   * the rest; `equal` (default) keeps the equal split. No effect with a plain second line.
   */
  readonly secondLineSpan?: 'equal' | 3 | 4;
  /** `small` sets the lead (`textKey`) in the body-2 style at every width; `default` keeps the body-1 style. */
  readonly leadSize?: 'default' | 'small';
  /** Without an action the band links to the contact form, like the default box. */
  readonly action?: ClosingBandAction;
  /** Dark tones use the band roles; `dark-gradient` fades to band-dark-end, like the page head. */
  readonly tone?: 'default' | 'dark' | 'dark-gradient';
  /** A decorative picture behind the band, darkened by an overlay: `/path` or `https://` only (the link rule of blocks). */
  readonly imageUrl?: string;
  /** Declared media key; takes precedence over imageUrl, including while loading or without a released image. */
  readonly imageKey?: string;
  /** Responsive candidates of the picture, `url width` pairs (`/media/a-800.webp 800w, /media/a-1600.webp 1600w`). */
  readonly imageSrcset?: string;
  /** The intrinsic size of the picture; both set, the browser reserves the space and the picture never shifts. */
  readonly imageWidth?: number;
  readonly imageHeight?: number;
}

/** The head of managed Pages and legal pages. Every field is optional; without it the starter head stays. */
export interface PageHeadOptions {
  readonly dateStyle?: 'default' | 'mono-accent';
  readonly eyebrowTone?: 'default' | 'primary' | 'secondary';
  /** `dark` puts the head on the full-width dark band. */
  readonly tone?: 'default' | 'dark' | 'dark-gradient';
  /** `content` aligns the head with the wide content edge instead of the narrow reading column; a list always does. */
  readonly align?: 'column' | 'content';
  /** The trail starts at the home page, also on a top-level page. */
  readonly breadcrumbHome?: boolean;
  /** Compact spacing and label type without hiding ancestors. */
  readonly breadcrumbDensity?: 'default' | 'compact';
  /** `muted`: ancestor links in a quiet colour without underline; independent of the density. */
  readonly breadcrumbTone?: 'default' | 'muted';
  /** Cap stacked pictures, containing the complete image; beside pictures keep their ratio. */
  readonly mediaStackedHeight?: 'default' | 'compact';
  /**
   * A line above the heading: a translation key, `parent` for the name of the section above or `section` for the
   * top-level section (the page itself on a top-level page); managed Pages.
   */
  readonly eyebrow?: 'parent' | 'section' | { readonly key: string };
  /**
   * The picture of a page (the teaser media): across the content width under the head (default), `beside` the title
   * from 768 px (stacked below it on a narrow screen) or `none` (not shown).
   */
  readonly media?: 'below' | 'beside' | 'none';
  /** The shape of the page picture: `16/9` (default, the teaser) or `6/5`. */
  readonly mediaRatio?: '16/9' | '6/5';
  /** The width of the picture `beside` the title, in columns of 12 (4, 5 or 6); default 6, the half width. */
  readonly mediaSpan?: 4 | 5 | 6;
  readonly mediaBreakpoint?: 'md' | 'lg';
  /** The eyebrow of legal pages (a translation key); applies on its own, an `eyebrow: { key }` takes precedence. */
  readonly legalEyebrow?: string;
  /** `regular` sets the lead in the regular-weight `text-lead` style (step 0.5, body face), not the body style. */
  readonly lead?: 'default' | 'regular';
}

/**
 * The project-wide frame options of content pages (managed Pages, legal pages), set through
 * `SITE_FOOTER.pageFrame` in `frontend/libs/project/shell.ts`. Opt-in: an empty object renders the starter pages.
 */
export interface PageFrameOptions {
  /** Legal prose size; the default keeps the accepted rich-text style. */
  readonly bodySize?: 'default' | 'small';
  readonly head?: PageHeadOptions;
  /** Subpage tiles: after the text (default), directly `under-head` or `none` (never shown). */
  readonly childTiles?: 'after-body' | 'under-head' | 'none';
  readonly closing?: ClosingBand;
  /**
   * Where the text and image blocks of a managed Page sit: in the centred reading column (default) or `content`, a
   * reading column that starts at the wide content edge, like a head with `align: 'content'`.
   */
  readonly bodyAlign?: 'column' | 'content';
  /**
   * The vertical padding of the full-width block bands: the fixed starter values (default) or `section`, the
   * `sectionGap` tokens of the design (`sectionGapMobile`, `sectionGapMd`, `sectionGap` from lg).
   */
  readonly bandSpacing?: 'default' | 'section';
}

export const PAGE_FRAME_OPTIONS = new InjectionToken<PageFrameOptions>('PAGE_FRAME_OPTIONS', {
  providedIn: 'root',
  factory: () => ({}),
});

export const injectPageFrame = (): PageFrameOptions => inject(PAGE_FRAME_OPTIONS);

/** The layout tokens the head picture sizes depend on (`design/tokens.json` layout: px, the gutter fluid in vw). */
export interface HeadSizesTokens {
  readonly pageWideWidth: number;
  readonly gutter: { readonly min: number; readonly fluid: number; readonly max: number };
  readonly breakpoints: { readonly md: number; readonly lg: number };
  /** The horizontal head grid gap in px (`gap-x-8`, eight multiples of `space.unit`). */
  readonly gap: number;
  /** `layout.scale`: the root font grows from 100 % at `from` px to `max` % at `to` px (the generated page frame). */
  readonly scale: { readonly from: number; readonly to: number; readonly max: number };
}

/** The starter tokens; a build-out passes its own (`STYLEGUIDE_DATA.layout`). */
export const STARTER_HEAD_SIZES_TOKENS: HeadSizesTokens = {
  pageWideWidth: 1088,
  gutter: { min: 16, fluid: 4, max: 48 },
  breakpoints: { md: 768, lg: 1024 },
  gap: 32,
  scale: { from: 2560, to: 3840, max: 125 },
};

/**
 * From `scale.from` the root font size grows linearly from 16 px to `scale.max` percent at `scale.to`
 * (`design/tokens.json` layout.scale, the page frame of emit-css), so a container of `rem` width gets wider there. A
 * browser resolves `rem` in `sizes` against 16 px and would pick a variant that is too small; these clauses give the
 * same width in px (issue 1439).
 */
function scaledRemSizes(rem: number, scale: HeadSizesTokens['scale']): string[] {
  const round = (value: number): number => Math.round(value * 100) / 100;
  const slope = Number(((((scale.max - 100) / 100) * 16) / (scale.to - scale.from)).toFixed(6));

  return [
    `(min-width: ${scale.to}px) ${round((rem * 16 * scale.max) / 100)}px`,
    `(min-width: ${scale.from}px) calc(${rem} * (16px + (100vw - ${scale.from}px) * ${slope}))`,
  ];
}

/**
 * The `sizes` of the picture in the head of a managed Page, from where it sits: below the text it spans the wide
 * container; beside the text from the selected breakpoint it takes `span` of the 12 columns, with the token gap.
 * The container is capped at `pageWideWidth`, otherwise the viewport less both clamped gutters; stacked is 100 vw.
 */
export function headPictureSizes(
  media: 'below' | 'beside',
  span: 4 | 5 | 6,
  tokens: HeadSizesTokens = STARTER_HEAD_SIZES_TOKENS,
  breakpoint: 'md' | 'lg' = 'md',
): string {
  const round = (value: number): number => Math.round(value * 100) / 100;
  const wide = round(tokens.pageWideWidth / 16);

  if (media === 'below') {
    return [
      ...scaledRemSizes(wide, tokens.scale),
      `(min-width: ${wide}rem) ${wide}rem`,
      '100vw',
    ].join(', ');
  }

  const { min, fluid, max } = tokens.gutter;
  const start = tokens.breakpoints[breakpoint];
  const fraction = span / 12;
  // The span includes its internal gaps, leaving (1 - fraction) of one gap to subtract from the container share.
  const gap = (tokens.gap / 16) * (1 - fraction);
  const fixed = (tokens.pageWideWidth / 16) * fraction - gap;
  const fluidCap = fluid < 50 ? tokens.pageWideWidth / (1 - (2 * fluid) / 100) : Infinity;
  const capPx = Math.max(
    tokens.pageWideWidth + 2 * min,
    Math.min(fluidCap, tokens.pageWideWidth + 2 * max),
  );
  const sizes = [
    ...scaledRemSizes(round(fixed), tokens.scale),
    `(min-width: ${round(Math.max(start, capPx) / 16)}rem) ${round(fixed)}rem`,
  ];
  // Split only where clamp changes within the beside range; the starter stays one fluid expression.
  const transitions = fluid > 0 && min < max ? [(100 * max) / fluid, (100 * min) / fluid] : [];
  let upper = capPx;

  for (const lower of [...transitions.filter(px => px > start && px < capPx), start]) {
    if (lower >= upper) continue;

    const gutter = Math.max(min, Math.min((fluid * (lower + upper)) / 200, max));
    const isFluid = gutter > min && gutter < max;
    const share = (isFluid ? 100 - 2 * fluid : 100) * fraction;
    const inset = gap + (isFluid ? 0 : (2 * gutter * fraction) / 16);

    sizes.push(`(min-width: ${round(lower / 16)}rem) calc(${round(share)}vw - ${round(inset)}rem)`);
    upper = lower;
  }

  return [...sizes, '100vw'].join(', ');
}
