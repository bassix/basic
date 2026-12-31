import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ContactCta, PageCard, PageHead, RichText } from '@basic/components';

import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';

import { CONTENT_PAGE_CARDS, CONTENT_PAGE_SAMPLE } from './content-page-sample';

/** Components: the content page, made of the page head, the rich text, the page cards and the contact band. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ContactCta, PageCard, PageHead, RichText, StyleguideNotes, StyleguideSection],
  selector: 'bx-styleguide-content-page',
  styleUrl: './styleguide-content-page.scss',
  templateUrl: './styleguide-content-page.html',
})
export class StyleguideContentPage {
  protected readonly sample = CONTENT_PAGE_SAMPLE;
  protected readonly cards = CONTENT_PAGE_CARDS;
  protected readonly crumbs = [
    { label: 'Home', href: '/' },
    { label: 'Services', href: '/' },
    { label: 'Web design' },
  ];
  protected readonly notes = ['column', 'cards', 'cta'].map(
    key => `styleguide.contentPage.notes.${key}`,
  );
  protected readonly compactCode =
    '<bx-page-card compact heading="Hosting" href="/en/services/hosting" teaser="..." />';
  protected readonly code = `<bx-page-head heading="Web design" lead="..." [breadcrumbs]="crumbs" />
<bx-rich-text [html]="page.bodyHtml" [responsiveMedia]="true" />
<bx-page-card heading="Hosting" href="/en/services/hosting" teaser="..." />
<bx-contact-cta />`;
}
