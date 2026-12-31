import {
  ChangeDetectionStrategy,
  Component,
  computed,
  PendingTasks,
  inject,
  input,
} from '@angular/core';
import { TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { StyleguidePresets } from '../presets';
import { STYLEGUIDE_PAGES } from '../styleguide-pages';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';
import { StyleguideToc } from '../toc/styleguide-toc';

/**
 * The frame of every style guide page (`/:lang/styleguide/...`, R-22-14): the navigation of the style guide on the
 * left (`bx-styleguide-toc`), then the heading and the lead of the page and its sections (the projected content). It
 * provides the texts of the scope `styleguide` and the theme presets to the sections. Title, description and
 * `noindex` come from the route data (`styleguideRoutes`).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideToc, TranslocoPipe],
  providers: [StyleguidePresets, provideTranslocoScope(STYLEGUIDE_SCOPE)],
  selector: 'bx-styleguide-layout',
  styleUrl: './styleguide-layout.scss',
  templateUrl: './styleguide-layout.html',
})
export class StyleguideLayout {
  /** The key of the page in STYLEGUIDE_PAGES (`basics`, `actions`, ...). */
  public readonly page = input.required<string>();

  /** Sections without an example on this site; the navigation leaves them out as well. */
  public readonly hiddenSections = input<readonly string[]>([]);

  protected readonly pages = computed(() => {
    const hidden = this.hiddenSections();
    if (!hidden.length) return STYLEGUIDE_PAGES;
    return STYLEGUIDE_PAGES.map(page =>
      page.key === this.page()
        ? { ...page, sections: page.sections.filter(item => !hidden.includes(item.anchor)) }
        : page,
    );
  });

  constructor() {
    const texts = inject(TranslocoService).selectTranslate(
      'pages.overview.title',
      {},
      STYLEGUIDE_SCOPE,
    );

    // the server response waits for the texts of the scope: the page is rendered in the language, not empty
    void inject(PendingTasks).run(() => firstValueFrom(texts));
  }
}
