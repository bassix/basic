import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { injectLocale } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';
import { STYLEGUIDE_PAGES } from '../styleguide-pages';

import rows from '#component-library';

/** A row of component-library.json (frontend/tools/component-library.mjs). */
export interface LibraryRow {
  readonly name: string;
  /** The key of the style guide page that shows the component, or null when no page does. */
  readonly group: string | null;
  readonly website: boolean;
  readonly admin: boolean;
}

/** A row as the table shows it: the address of its group page and the key of its "used in" text. */
export interface LibraryEntry extends LibraryRow {
  readonly path: readonly string[] | null;
  readonly usedIn: 'both' | 'website' | 'admin' | 'none';
}

const USED_IN = { '11': 'both', '10': 'website', '01': 'admin', '00': 'none' } as const;

/**
 * The rows by group, then by name: the component groups and Forms in the order of the navigation first, then the other
 * layer pages that show a component (Basics, Templates), rows without group last.
 */
export function libraryEntries(source: readonly LibraryRow[]): LibraryEntry[] {
  const count = STYLEGUIDE_PAGES.length;
  const order = (row: LibraryRow): number => {
    const index = STYLEGUIDE_PAGES.findIndex(page => page.key === row.group);
    const page = STYLEGUIDE_PAGES[index];

    if (page === undefined) {
      return 2 * count;
    }

    return page.parent === 'components' || page.key === 'forms' ? index : count + index;
  };

  return [...source]
    .sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name))
    .map(row => ({
      ...row,
      path: STYLEGUIDE_PAGES.find(page => page.key === row.group)?.path.split('/') ?? null,
      usedIn: USED_IN[`${Number(row.website)}${Number(row.admin)}` as keyof typeof USED_IN],
    }));
}

/**
 * Components: the library of every component of libs/core/components with the page that shows it and where the
 * applications use it, generated from the imports by `yarn tokens:build` (component-library.json), never by hand.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideNotes, RouterLink, StyleguideSection, TranslocoPipe],
  selector: 'bx-styleguide-library',
  styleUrls: ['../styleguide-table.scss', './styleguide-library.scss'],
  templateUrl: './styleguide-library.html',
})
export class StyleguideLibrary {
  protected readonly locale = injectLocale();
  protected readonly entries = libraryEntries(rows);
  protected readonly code =
    `# frontend/: write libs/project/basics-generated/component-library.json (test, build and start run it first)
corepack yarn tokens:build
# fails when the file no longer matches the imports
corepack yarn tokens:check

// one row per folder of libs/core/components
import rows from '#component-library';
// { "name": "button", "group": "actions", "website": true, "admin": true }`;
}
