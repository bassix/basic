import { ChangeDetectionStrategy, Component, input, output, computed } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon, Switch } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { type ModuleCard, type ModuleRow } from '../modules-data';

/** The same module facts and state in Settings and in a contained public example. Actions belong to the caller. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Switch, RouterLink, TranslocoPipe],
  selector: 'bx-module-card',
  templateUrl: './module-card.html',
  styleUrl: './module-card.scss',
})
export class ModuleCardView {
  public readonly card = input.required<ModuleCard>();
  public readonly level = input<2 | 3>(2);
  public readonly settings = input<{ area: string; href: string | undefined }>();
  public readonly row = input<ModuleRow>();
  public readonly editable = input(false);
  public readonly busy = input(false);
  public readonly request = output<void>();
  public readonly jump = output<string>();
  protected readonly blocked = computed(
    () => this.row()?.requires.some(item => item.state === 'off') ?? false,
  );
  protected readonly details = computed(() => {
    const card = this.card();
    if (card.id.startsWith('project_'))
      return ['admin', 'website', 'data'].map(
        key => card.facts.find(fact => fact.label === 'admin.modules.fact.' + key)?.text,
      );
    return ['navigation', 'website', 'data'].map(
      key => 'admin.modules.details.' + card.id + '.' + key,
    );
  });
}
