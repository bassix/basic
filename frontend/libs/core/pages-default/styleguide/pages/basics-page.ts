import { ChangeDetectionStrategy, Component } from '@angular/core';

import { StyleguideBrand } from '../brand/styleguide-brand';
import { StyleguideBreakpoints } from '../breakpoints/styleguide-breakpoints';
import { StyleguideColors } from '../colors/styleguide-colors';
import { StyleguideGuides } from '../guides/styleguide-guides';
import { StyleguideIcons } from '../icons/styleguide-icons';
import { StyleguideInteraction } from '../interaction/styleguide-interaction';
import { StyleguideLayout } from '../layout/styleguide-layout';
import { StyleguideLists } from '../lists/styleguide-lists';
import { StyleguideQuote } from '../quotes/styleguide-quote';
import { StyleguideShapes } from '../shapes/styleguide-shapes';
import { StyleguideSpacing } from '../spacing/styleguide-spacing';
import { StyleguideThemes } from '../themes/styleguide-themes';
import { StyleguideTypeScale } from '../type-scale/styleguide-type-scale';
import { StyleguideTypography } from '../typography/styleguide-typography';

/**
 * `/:lang/styleguide/basics`: the foundations from design/tokens.json: colour and themes, brand, type, space, shape,
 * motion, breakpoints and the frame, icons and the layer order.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    StyleguideBrand,
    StyleguideBreakpoints,
    StyleguideColors,
    StyleguideGuides,
    StyleguideIcons,
    StyleguideInteraction,
    StyleguideLayout,
    StyleguideLists,
    StyleguideQuote,
    StyleguideShapes,
    StyleguideSpacing,
    StyleguideThemes,
    StyleguideTypeScale,
    StyleguideTypography,
  ],
  selector: 'bx-styleguide-basics-page',
  template: `<bx-styleguide-layout page="basics">
    <bx-styleguide-colors />
    <bx-styleguide-themes />
    <bx-styleguide-brand />
    <bx-styleguide-type-scale />
    <bx-styleguide-typography />
    <bx-styleguide-lists />
    <bx-styleguide-spacing />
    <bx-styleguide-shapes />
    <bx-styleguide-interaction />
    <bx-styleguide-breakpoints />
    <bx-styleguide-icons />
    <bx-styleguide-guides guide="layers" />
    <bx-styleguide-quote />
  </bx-styleguide-layout>`,
})
export class BasicsPage {}
