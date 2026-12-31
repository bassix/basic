import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { RichText } from '@basic/components';

import { injectScopedTexts } from '../scoped-texts';
import { StyleguideSection } from '../section/styleguide-section';
import { CONTENT_FORMATTING_FEATURES } from '../styleguide-pages';

/** Rendered editorial Markdown and its matching source in the guide language. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RichText, StyleguideSection],
  selector: 'bx-styleguide-formatting',
  templateUrl: './styleguide-formatting.html',
})
export class StyleguideFormatting {
  private readonly formatting = CONTENT_FORMATTING_FEATURES.map(id => ({
    id,
    texts: injectScopedTexts('formatting.samples.' + id, ['source', 'html']),
  }));
  protected readonly examples = computed(() =>
    this.formatting.map(({ id, texts }) => {
      const { source, html } = texts();

      return {
        id,
        source,
        // CommonMark has no image dimensions; reserve the bundled SVG's intrinsic size.
        html: id === 'image' ? html.replace('<img ', '<img width="1200" height="800" ') : html,
      };
    }),
  );
}
