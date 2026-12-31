import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { SiteApi } from '@basic/api';
import { injectLocale } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';
import { catchError, of, switchMap } from 'rxjs';

import { StarterDiagram } from '../../starter-pictures/starter-diagram/starter-diagram';
import { StarterIllustration } from '../../starter-pictures/starter-illustration/starter-illustration';
import { StarterTopicPage } from '../../starter-topics/starter-topic-page/starter-topic-page';
import { reading } from '../../starter-topics/topic';
import { type AdminVariant, StyleguideAdmin } from '../admin/styleguide-admin';
import { StyleguideLayout } from '../layout/styleguide-layout';
import { StyleguidePageFrame } from '../page-frame/styleguide-page-frame';
import { StyleguideSection } from '../section/styleguide-section';
import { StyleguideShells } from '../shells/styleguide-shells';
import { StyleguideSite } from '../site/styleguide-site';
import { StyleguideTemplates } from '../templates/styleguide-templates';

/**
 * `/:lang/styleguide/templates`: the page frame, the public shell, the hero and the sections, the admin frame with its
 * modes and the auth shell.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    StarterDiagram,
    StarterIllustration,
    StarterTopicPage,
    StyleguideSection,
    StyleguideAdmin,
    StyleguideLayout,
    StyleguidePageFrame,
    StyleguideShells,
    StyleguideSite,
    StyleguideTemplates,
    TranslocoPipe,
  ],
  selector: 'bx-styleguide-templates-page',
  template: `<bx-styleguide-layout page="templates" [hiddenSections]="example() ? [] : starterSections">
    <bx-styleguide-page-frame />
    <bx-styleguide-site />
    <bx-styleguide-templates />
    <bx-styleguide-admin layout />
    <bx-styleguide-admin [variants]="frameVariants" />
    <bx-styleguide-shells />
    <bx-styleguide-site optionExamples />
    <bx-styleguide-admin [variants]="['palette']" />
    @if (example(); as view) {
      <bx-styleguide-section anchor="starter-topics" titleKey="topics.explore" whenKey="topics.when"
        [code]="sample">
        <bx-starter-topic-page [example]="view" />
      </bx-styleguide-section>
      <bx-styleguide-section anchor="starter-pictures" titleKey="styleguide.templates.starterPictures.title"
        whenKey="styleguide.templates.starterPictures.when" [code]="pictureSample">
        @if (picture(); as diagram) {
          <bx-starter-diagram name="project" [labels]="diagram.labels" [alt]="diagram.alt" [caption]="diagram.caption" />
        }
        <bx-starter-illustration name="foundation" [alt]="'starter.foundation.alt' | transloco" />
      </bx-styleguide-section>
    }
  </bx-styleguide-layout>`,
})
export class TemplatesPage {
  protected readonly sample = '<bx-starter-topic-page [example]="view" />';
  protected readonly pictureSample =
    `<bx-starter-diagram name="project" [labels]="labels" [alt]="alt" [caption]="caption" />
<bx-starter-illustration name="foundation" [alt]="alt" />`;
  /** Both belong to the presentation of the starter, which a build-out does not have. */
  protected readonly starterSections = ['starter-topics', 'starter-pictures'] as const;
  private readonly locale = injectLocale();
  protected readonly example = toSignal(
    inject(SiteApi)
      .get()
      .pipe(
        switchMap(site =>
          site.home?.modules?.length ? reading('modules', this.locale(), site.home) : of(null),
        ),
        catchError(() => of(null)),
      ),
  );

  protected readonly picture = computed(
    () => this.example()?.articles.project.sections.find(section => section.picture)?.picture,
  );

  /** The admin variants that belong to the admin frame. */
  protected readonly frameVariants: readonly AdminVariant[] = ['sidebarEntry', 'forbidden'];
}
