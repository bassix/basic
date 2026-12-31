import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { Menu, MenuButton } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';

/** Components: the menu button and its menu of actions. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Menu, MenuButton, StyleguideNotes, StyleguideSection, TranslocoPipe],
  selector: 'bx-styleguide-menu',
  styleUrl: './styleguide-menu.scss',
  templateUrl: './styleguide-menu.html',
})
export class StyleguideMenu {
  /** The states that a menu button shows besides the open one. */
  protected readonly states = ['normal', 'hover', 'focus'] as const;
  protected readonly lastAction = signal<string | null>(null);
  protected readonly menuNotes = ['open', 'arrows', 'escape', 'role', 'disabled'].map(
    key => `styleguide.navigation.notes.menu.${key}`,
  );
  protected readonly menuCode = `<bx-menu
  label="Actions"
  [items]="[{ id: 'rename', label: 'Rename' }, { id: 'delete', label: 'Delete' }]"
  (chosen)="run($event)"
 />

<bx-menu-button icon="more_vert" align="end" placement="auto" touch label="Actions">
  <button type="button" role="menuitem" tabindex="-1">Rename</button>
  <button type="button" role="menuitem" tabindex="-1" disabled aria-describedby="reason">Delete</button>
</bx-menu-button>`;

  protected run(action: string): void {
    this.lastAction.set(action);
  }
}
