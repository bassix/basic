import { ChangeDetectionStrategy, Component } from '@angular/core';
import { MotionPause } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideLayout } from '../../layout/styleguide-layout';
import { MotionExamples } from '../../motion/motion-examples/motion-examples';
import { StyleguideSection } from '../../section/styleguide-section';
import { SCHEMES } from '../../styleguide-data';
import { ThemeStage } from '../../themes/theme-stage';
import { BUILD_OUT_CODE } from '../build-out-code';
import { BuildOutConsentDemo } from '../build-out-consent-demo/build-out-consent-demo';
import { BuildOutDeferredDemo } from '../build-out-deferred-demo/build-out-deferred-demo';
import { BuildOutLanguageDemo } from '../build-out-language-demo/build-out-language-demo';
import { BuildOutModuleDemo } from '../build-out-module-demo/build-out-module-demo';
import { BuildOutPaletteDemo } from '../build-out-palette-demo/build-out-palette-demo';
import { BUILD_OUT_SECTIONS } from '../build-out-sections';

/** A lazy public guide to the starter's extension contracts. Every enhanced example owns its state. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    StyleguideLayout,
    StyleguideSection,
    MotionExamples,
    MotionPause,
    ThemeStage,
    TranslocoPipe,
    BuildOutPaletteDemo,
    BuildOutModuleDemo,
    BuildOutConsentDemo,
    BuildOutDeferredDemo,
    BuildOutLanguageDemo,
  ],
  selector: 'bx-build-outs-page',
  templateUrl: './build-outs-page.html',
  styleUrl: './build-outs-page.scss',
})
export class BuildOutsPage {
  protected readonly code = BUILD_OUT_CODE;
  protected readonly sections = BUILD_OUT_SECTIONS;
  protected readonly schemes = SCHEMES;
  protected readonly docs = 'https://github.com/bassix/basic/blob/main/docs/extension-points.md#';
}
