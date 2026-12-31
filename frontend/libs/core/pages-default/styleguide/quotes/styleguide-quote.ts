import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RichText } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { injectLocale } from '../locale';
import { StyleguideSection } from '../section/styleguide-section';

/** Semantic quote markup, rendered through the same rich-text surface used by public pages. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RichText, RouterLink, StyleguideSection, TranslocoPipe],
  selector: 'bx-styleguide-quote',
  styleUrl: './styleguide-quote.scss',
  template: `<bx-styleguide-section
    anchor="basics-quotes"
    titleKey="styleguide.sections.quotes.title"
    whenKey="styleguide.sections.quotes.when"
    [code]="code"
  >
    <bx-rich-text [html]="'styleguide.quotes.exampleHtml' | transloco" />
    <p><a routerLink="../email" [queryParams]="{ template: 'contact-reply', locale: locale() }" fragment="shells-email">
      {{ 'styleguide.quotes.emailLink' | transloco }}
    </a></p>
  </bx-styleguide-section>`,
})
export class StyleguideQuote {
  protected readonly locale = injectLocale();
  protected readonly code = `<blockquote>
  <p>Could you send the revised proposal by Friday?</p>
</blockquote>`;
}
