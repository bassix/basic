import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { injectNumberFormat } from '../locale';
import { StyleguidePresets } from '../presets';
import { StyleguideSection } from '../section/styleguide-section';
import { SCHEMES, STYLEGUIDE_DATA, roleRows } from '../styleguide-data';

/** Basics: the focus ring and the motion durations. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, StyleguideSection, TranslocoPipe],
  selector: 'bx-styleguide-interaction',
  styleUrls: ['../styleguide-table.scss', './styleguide-interaction.scss'],
  templateUrl: './styleguide-interaction.html',
})
export class StyleguideInteraction {
  protected readonly number = injectNumberFormat();
  protected readonly durations = Object.entries(STYLEGUIDE_DATA.duration);
  protected readonly focusPairs = computed(() => {
    const row = roleRows(this.presets.current()).find(item => item.role === 'focus-ring');

    return SCHEMES.flatMap(scheme =>
      (row?.contrast[scheme] ?? []).map(item => ({ scheme, ...item })),
    );
  });
  protected readonly focusCode = `button:focus-visible {
  @apply outline-2 outline-offset-2 outline-focus-ring;
}`;
  protected readonly motionCode = `:root {
  --bx-duration-fast: 150ms;
  --bx-duration-base: 200ms;
  --bx-ease-standard: cubic-bezier(0.2, 0, 0, 1);
}`;

  private readonly presets = inject(StyleguidePresets);
}
