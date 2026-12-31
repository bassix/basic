import { ChangeDetectionStrategy, Component } from '@angular/core';
import { type RankItem, RankList } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';

/** Addresses of an invented joinery: they read the same in every language. */
const PAGES: readonly RankItem[] = [
  { name: '/en/services', count: 450 },
  { name: '/en/services/fitted-wardrobes-for-sloping-ceilings-and-alcoves', count: 314 },
  { name: '/en/contact', count: 251 },
  { name: '/en/blog/oak-stairs', count: 213 },
  { name: '/en/services/stairs', count: 164 },
  { name: '/en/about', count: 136 },
  { name: '/en/blog', count: 98 },
  { name: '/de', count: 55 },
  { name: '/en/legal-notice', count: 37 },
];

/** The ranking (issue 2615): the first five lines in a card and all of them with their share in two columns. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RankList, StyleguideNotes, StyleguideSection, TranslocoPipe],
  selector: 'bx-styleguide-rank',
  styleUrl: './styleguide-rank.scss',
  templateUrl: './styleguide-rank.html',
})
export class StyleguideRank {
  protected readonly total = 2727;
  protected readonly notes = ['text', 'bar', 'long', 'room'].map(
    key => `styleguide.display.notes.rank.${key}`,
  );
  protected readonly code = `<bx-rank-list
  label="Most read pages"
  nameLabel="Page"
  countLabel="Views"
  [items]="[
    { name: '/en', count: 791, note: 'Home page' },
    { name: '/en/services', count: 450 },
  ]"
  [room]="5"
/>
<bx-rank-list
  label="Most read pages"
  nameLabel="Page"
  countLabel="Views"
  shareLabel="Share"
  [shareOf]="2727"
  [columns]="2"
  [wrap]="true"
  [items]="pages"
/>`;

  protected items(home: string): readonly RankItem[] {
    return [{ name: '/en', count: 791, note: home }, ...PAGES];
  }
}
