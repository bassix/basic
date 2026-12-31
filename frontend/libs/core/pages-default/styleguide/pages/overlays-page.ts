import { ChangeDetectionStrategy, Component } from '@angular/core';

import { StyleguideLayout } from '../layout/styleguide-layout';
import { StyleguideMenu } from '../menu/styleguide-menu';
import { StyleguideOverlays } from '../overlays/styleguide-overlays';

/** `/:lang/styleguide/components/overlays`: dialog, drawer, menu and tooltip. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideLayout, StyleguideMenu, StyleguideOverlays],
  selector: 'bx-styleguide-overlays-page',
  template: `<bx-styleguide-layout page="overlays">
    <bx-styleguide-overlays />
    <bx-styleguide-menu />
  </bx-styleguide-layout>`,
})
export class OverlaysPage {}
