import { ChangeDetectionStrategy, Component, ViewEncapsulation } from '@angular/core';

/**
 * The list of a `bx-menu-button`; its entries are its children. They belong to the template of the page, where
 * encapsulated styles of the menu do not reach them, so the look that every menu shares is not encapsulated and starts
 * at this element.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  selector: 'bx-menu-entries',
  styleUrl: './menu-entries.scss',
  template: '<ng-content />',
})
export class MenuEntries {}
