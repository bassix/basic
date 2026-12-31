import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ContactCta, FormatDate, PAGE_FRAME_OPTIONS, PageHead } from '@basic/components';
import { BlogTeaser } from '@basic/contexts/blog/cards';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideSection } from '../section/styleguide-section';
import { StyleguideClosingGradient } from '../styleguide-closing-gradient/styleguide-closing-gradient';
import { StyleguideLegalOptions } from '../styleguide-legal-options/styleguide-legal-options';

const PICTURE = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgb(127,179,213)"/><stop offset="1" stop-color="rgb(243,227,195)"/></linearGradient></defs><rect width="1200" height="800" fill="url(#s)"/><circle cx="900" cy="230" r="70" fill="rgb(255,243,176)"/><path d="M0 560 L220 360 L420 520 L640 300 L860 500 L1050 380 L1200 470 V800 H0Z" fill="rgb(108,139,115)"/><path d="M0 660 L260 520 L520 640 L800 540 L1200 680 V800 H0Z" fill="rgb(63,95,74)"/></svg>',
)}`;

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-styleguide-project-closing',
  imports: [TranslocoPipe],
  styleUrl: './styleguide-project-closing.scss',
  template: `<h3>{{ 'page.cta.title' | transloco }}</h3><p>{{ 'page.cta.text' | transloco }}</p>`,
})
class StyleguideProjectClosing {}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-styleguide-closing-component',
  imports: [ContactCta],
  providers: [
    {
      provide: PAGE_FRAME_OPTIONS,
      useValue: {
        closing: {
          titleKey: 'page.cta.title',
          component: StyleguideProjectClosing,
          padding: 'none',
          tone: 'dark',
        },
      },
    },
  ],
  template: '<bx-contact-cta />',
})
class StyleguideClosingComponent {}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-styleguide-closing-band',
  imports: [ContactCta],
  providers: [
    {
      provide: PAGE_FRAME_OPTIONS,
      useValue: {
        closing: {
          titleKey: 'styleguide.contentPage.closingTitle',
          textKey: 'page.cta.text',
          secondLineKey: 'styleguide.contentPage.compactHead.when',
          secondLineStyle: 'accent',
          layout: 'stacked',
          padding: 'default',
        },
      },
    },
  ],
  template: '<bx-contact-cta />',
})
class StyleguideClosingBand {}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-styleguide-closing-band-claim',
  imports: [ContactCta],
  providers: [
    {
      provide: PAGE_FRAME_OPTIONS,
      useValue: {
        closing: {
          titleKey: 'styleguide.contentPage.closingTitle',
          textKey: 'page.cta.text',
          secondLineKey: 'page.cta.title',
          secondLineStyle: 'accent-tilted',
          secondLineSpan: 3,
          leadSize: 'small',
          layout: 'split',
          tone: 'dark',
        },
      },
    },
  ],
  template: '<bx-contact-cta />',
})
class StyleguideClosingBandClaim {}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BlogTeaser,
    FormatDate,
    TranslocoPipe,
    StyleguideClosingComponent,
    StyleguideClosingGradient,
    StyleguideClosingBandClaim,
    PageHead,
    StyleguideClosingBand,
    StyleguideSection,
    StyleguideLegalOptions,
  ],
  selector: 'bx-styleguide-content-options',
  styleUrl: '../content-page/styleguide-content-page.scss',
  templateUrl: './styleguide-content-options.html',
})
export class StyleguideContentOptions {
  protected readonly legalCaption = "pageFrame: { bodyAlign: 'content', bodySize: 'small' }";
  /** A landscape illustration as a data URI, so the example needs no image file; its 3:2 ratio shows the cap. */
  protected readonly picture = {
    alt: '',
    variants: [{ url: PICTURE, width: 1200, height: 800, mime: 'image/svg+xml' }],
  };
  protected readonly pictureUrl = PICTURE;
  protected readonly componentCaption =
    "closing: { titleKey: 'page.cta.title', component: ProjectClosing, padding: 'none' }";
  protected readonly claimCaption =
    "closing: { layout: 'split', secondLineStyle: 'accent-tilted', secondLineSpan: 3, leadSize: 'small', tone: 'dark' }";
  protected readonly variants = [
    {
      id: 'default',
      density: 'default',
      media: 'below',
      breakpoint: 'md',
      caption:
        "breadcrumbDensity: 'default', mediaStackedHeight: 'default', mediaFrame: 'rounded', media: 'below'",
    },
    {
      id: 'compact',
      density: 'compact',
      media: 'below',
      breakpoint: 'md',
      caption:
        "breadcrumbDensity: 'compact', mediaStackedHeight: 'compact', mediaFrame: 'rounded', media: 'below'",
    },
    {
      id: 'beside',
      density: 'compact',
      media: 'beside',
      breakpoint: 'md',
      caption:
        "breadcrumbDensity: 'compact', media: 'beside' from md (no picture cap beside the text)",
    },
  ] as const;

  protected readonly crumbs = [
    { label: 'Home', href: '/' },
    { label: 'Services', href: '/' },
    { label: 'Web design' },
  ];
}
