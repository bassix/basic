import { ChangeDetectionStrategy, Component } from '@angular/core';

import { type AdminVariant, StyleguideAdmin } from '../admin/styleguide-admin';
import { BlockExamplesDemo } from '../features/block-examples-demo';
import { ContentEditorDemo } from '../features/content-editor-demo/content-editor-demo';
import { PageListDemo } from '../features/page-list-demo/page-list-demo';
import { StyleguideFeatures } from '../features/styleguide-features';
import { StyleguideNewsletter } from '../features/styleguide-newsletter';
import { StyleguideLayout } from '../layout/styleguide-layout';
import { StyleguideSection } from '../section/styleguide-section';
import { ThemeStage } from '../themes/theme-stage';

/** `/:lang/styleguide/features`: the features of the starter, the admin variants of their pages. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    StyleguideAdmin,
    StyleguideFeatures,
    StyleguideLayout,
    StyleguideNewsletter,
    BlockExamplesDemo,
    PageListDemo,
    ContentEditorDemo,
    StyleguideSection,
    ThemeStage,
  ],
  selector: 'bx-styleguide-features-page',
  styleUrl: './features-page.scss',
  template: `<bx-styleguide-layout page="features">
    <bx-styleguide-features />
    <bx-styleguide-admin [variants]="variants" />
    <bx-styleguide-newsletter />
    <bx-styleguide-section anchor="block-examples" titleKey="styleguide.blockExamples.title" whenKey="styleguide.blockExamples.when" [code]="examplesCode">
      <bx-block-examples-demo />
    </bx-styleguide-section>
    <bx-styleguide-section anchor="page-list" titleKey="styleguide.features.pageList.title" whenKey="styleguide.features.pageList.when" [code]="pageListCode">
      @for (scheme of schemes; track scheme) {
        <div bxThemeStage="basic" [bxThemeScheme]="scheme"><bx-page-list-demo /></div>
      }
    </bx-styleguide-section>
    <bx-styleguide-section anchor="contents-workspace" titleKey="styleguide.features.contentsWorkspace.title" whenKey="styleguide.features.contentsWorkspace.when" [code]="contentsCode">
      @for (scheme of schemes; track scheme) {
        <div class="contents-stage" bxThemeStage="basic" [bxThemeScheme]="scheme">
          <bx-page-list-demo kind="content" />
          <bx-content-editor-demo mode="body" />
          <bx-content-editor-demo mode="trash" />
        </div>
      }
    </bx-styleguide-section>
  </bx-styleguide-layout>`,
})
export class FeaturesPage {
  protected readonly examplesCode = '<bx-block-examples [locale]="contentLocale()" />';
  protected readonly pageListCode =
    '<bx-list-language-states [languages]="languages" />\n<bx-list-toolbar [selected]="ids.length" [actions]="actions" [result]="result" changedLabel="moved" (acted)="run($event)" (cleared)="clear()">…</bx-list-toolbar><bx-page-create-dialog /><bx-page-lifecycle />';
  protected readonly contentsCode =
    '<bx-page-lifecycle kind="content" /><bx-content-body [name]="name" [blocks]="blocks" [locale]="locale" [types]="types" />';
  protected readonly schemes = ['light', 'dark'] as const;
  /** The admin variants of the feature pages: contact requests, settings and users. */
  protected readonly variants: readonly AdminVariant[] = [
    'tableHeader',
    'formRow',
    'states',
    'profiles',
    'blocked',
    'hint',
    'media-detail',
    'visibility-period',
  ];
}
