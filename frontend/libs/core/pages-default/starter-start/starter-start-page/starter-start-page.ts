import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Badge, injectLocale } from '@basic/components';
import { NewsletterSection } from '@basic/contexts/newsletter';
import { topicUrl } from '@basic/i18n';
import {
  BrandBanner,
  ContentSection,
  FOOTER_OPTIONS,
  administrationSignInAddress,
} from '@basic/templates';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import type { Label, Labels } from '../../starter-pictures/sketch';
import { StarterDiagram } from '../../starter-pictures/starter-diagram/starter-diagram';
import { StarterIllustration } from '../../starter-pictures/starter-illustration/starter-illustration';

const FLOW = 'starter.flow.';

/**
 * The start page of the plain starter: what the project is, in three points: the AI software factory, the
 * website foundation and the outlook. It is shown only while `STARTER_PRESENTATION` (libs/project/site.ts) is on; a
 * build-out switches it off and keeps its own start page. The brand banner is the head; the sections alternate text
 * and picture like the start page of the build-out example. Texts and labels: `starter.*` of the core catalogue.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Badge,
    BrandBanner,
    ContentSection,
    NewsletterSection,
    RouterLink,
    StarterDiagram,
    StarterIllustration,
    TranslocoPipe,
  ],
  selector: 'bx-starter-start-page',
  styleUrl: './starter-start-page.scss',
  templateUrl: './starter-start-page.html',
})
export class StarterStartPage {
  protected readonly topicUrl = topicUrl;
  protected readonly factoryPoints = ['a', 'b', 'c', 'd'] as const;
  /** The hand-overs of the factory picture, in the order of its numbers. */
  protected readonly steps = ['s1', 's2', 's3', 's4', 's5', 's6'] as const;
  protected readonly specialPoints = ['a', 'b', 'c', 'd', 'e'] as const;
  protected readonly outlook = ['shop', 'portal', 'business'] as const;
  /** The newsletter section closes the page where the site places it on the start page (as on the build-out's). */
  protected readonly newsletter = (
    inject(FOOTER_OPTIONS).newsletter?.placements ?? ['home', 'contact']
  ).includes('home');
  protected readonly locale = injectLocale();
  protected readonly signIn = computed(() => administrationSignInAddress(this.locale()));
  private readonly texts = inject(TranslocoService);
  /** The labels of the factory picture: `name`, and `nameText` where the name has an explanation. */
  protected readonly labels = computed<Labels>(() => {
    const flow = Object.entries(this.texts.getTranslation(this.locale()))
      .filter(([key]) => key.startsWith(FLOW))
      .map(([key, text]) => [key.slice(FLOW.length), String(text)] as const);
    const all = new Map(flow);
    return Object.fromEntries(
      flow
        .filter(([key]) => !key.endsWith('Text'))
        .map(([key, title]): [string, Label] => {
          const text = all.get(`${key}Text`);
          return [key, text === undefined ? title : [title, text]];
        }),
    );
  });
}
