import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { injectNumberFormat } from '../locale';
import { StyleguidePresets } from '../presets';
import { StyleguideSection } from '../section/styleguide-section';
import { SCHEMES, TONES, paletteRows, roleRows } from '../styleguide-data';
import { Swatch } from '../swatch/swatch';

/** Basics: every color role in light and dark with variable and contrast value, and the tonal palettes per seed. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideSection, Swatch, TranslocoPipe],
  selector: 'bx-styleguide-colors',
  styleUrls: ['../styleguide-table.scss', './styleguide-colors.scss'],
  templateUrl: './styleguide-colors.html',
})
export class StyleguideColors {
  protected readonly number = injectNumberFormat();
  protected readonly schemes = SCHEMES;
  protected readonly tones = TONES;
  protected readonly roleGroups = computed(() => {
    const rows = roleRows(this.presets.current());
    const categorical = (role: string): boolean => /^(on-)?cat-\d+$/.test(role);
    const project = (role: string): boolean => /^(on-)?project-/.test(role);
    const categories = rows.filter(row => categorical(row.role));
    const projects = rows.filter(row => project(row.role));

    return [
      { name: 'roles', rows: rows.filter(row => !categorical(row.role) && !project(row.role)) },
      ...(categories.length > 0 ? [{ name: 'categorical', rows: categories }] : []),
      ...(projects.length > 0 ? [{ name: 'project.colors', rows: projects }] : []),
    ];
  });
  protected readonly palettes = computed(() => paletteRows(this.presets.current()));
  protected readonly rolesCode = `<button class="save">Save</button>

/* save.scss */
@reference "#basic.css";

.save {
  @apply bg-primary text-on-primary; /* var(--bx-primary) on var(--bx-on-primary) */
}`;
  protected readonly palettesCode = `@apply bg-primary-40;   /* var(--bx-palette-primary-40) */
@apply text-neutral-10;  /* tone 10 of the neutral palette */`;

  private readonly presets = inject(StyleguidePresets);
}
