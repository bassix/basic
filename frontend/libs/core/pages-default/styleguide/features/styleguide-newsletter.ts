import { ChangeDetectionStrategy, Component } from '@angular/core';
import { PublicModuleState } from '@basic/api';
import { NewsletterOffer, NewsletterSection } from '@basic/contexts/newsletter';
import { NewsletterApi } from '@basic/contexts/newsletter/api';
import { EMPTY, of, throwError } from 'rxjs';

import { StyleguideSection } from '../section/styleguide-section';
import { ThemeStage } from '../themes/theme-stage';

/** The newsletter sign-up in both box widths and schemes; last on its page, so no section follows it. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NewsletterSection, StyleguideSection, ThemeStage],
  selector: 'bx-styleguide-newsletter',
  providers: [
    NewsletterOffer,
    // Document the component even when the live site's newsletter module is inactive.
    {
      provide: PublicModuleState,
      useValue: { publicActive: (module: string) => of(module === 'newsletter') },
    },
    {
      provide: NewsletterApi,
      useValue: {
        publicLists: () =>
          of({ available: true, lists: [{ id: 'demo', key: 'news', names: { en: 'News' } }] }),
        token: () => EMPTY,
        subscribe: () => throwError(() => new Error('Style guide example')),
      },
    },
  ],
  styleUrl: './styleguide-newsletter.scss',
  templateUrl: './styleguide-newsletter.html',
})
export class StyleguideNewsletter {
  protected readonly schemes = ['light', 'dark'] as const;
}
