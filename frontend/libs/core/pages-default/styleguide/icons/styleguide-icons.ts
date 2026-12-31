import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ICON_PATHS, Icon, type IconName } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';

/** Basics: the icon set of `bx-icon`, decorative and with a label. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, StyleguideNotes, StyleguideSection, TranslocoPipe],
  selector: 'bx-styleguide-icons',
  styleUrl: './styleguide-icons.scss',
  templateUrl: './styleguide-icons.html',
})
export class StyleguideIcons {
  protected readonly icons = Object.keys(ICON_PATHS) as IconName[];
  protected readonly iconNotes = ['decorative', 'labelled', 'source'].map(
    key => `styleguide.actions.notes.icon.${key}`,
  );
  protected readonly iconCode = `<bx-icon name="send" />
<bx-icon name="error" label="Error" />`;
}
