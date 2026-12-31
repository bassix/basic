import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import {
  Avatar,
  Badge,
  type BadgeTone,
  Button,
  Card,
  Chip,
  EmptyState,
  FormatDate,
  FormatNumber,
  injectLocale,
  List,
  Table,
  type TableColumn,
  type TableRow,
} from '@basic/components';
import { PostCard } from '@basic/contexts/blog/cards';
import {
  formatDuration,
  formatNumber,
  formatTimestamp,
  LANGUAGE_NAMES,
  SUPPORTED_LOCALES,
} from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideNotes } from '../notes/styleguide-notes';
import { injectScopedTexts } from '../scoped-texts';
import { StyleguideSection } from '../section/styleguide-section';

/** Fixed example values of the formatting section: 25.10.2026 14:04 UTC (15:04 in Berlin), a number and a wait. */
export const FORMAT_EXAMPLE = { timestamp: '2026-10-25T14:04:00Z', number: 1234567.89, wait: 150 };

/** Rows of the table examples: names of cities are not translated; numbers and dates follow the language. */
export const CITY_ROWS: readonly TableRow[] = [
  { city: 'Dormagen', population: 64000, area: 85.6, updated: '2026-10-20T08:15:00Z' },
  { city: 'Hamburg', population: 1850000, area: 755.2, updated: '2026-10-21T14:40:00Z' },
  { city: 'Köln', population: 1090000, area: 405, updated: '2026-10-19T21:05:00Z' },
  { city: 'Frankfurt', population: 760000, area: 248.3, updated: '2026-10-22T06:30:00Z' },
  { city: 'Stuttgart', population: 630000, area: 207.3, updated: '2026-10-18T12:00:00Z' },
  { city: 'Düsseldorf', population: 620000, area: 217.4, updated: '2026-10-23T17:45:00Z' },
  { city: 'Leipzig', population: 600000, area: 297.8, updated: '2026-10-17T09:20:00Z' },
  { city: 'Dortmund', population: 590000, area: 280.7, updated: '2026-10-24T10:10:00Z' },
  { city: 'Essen', population: 580000, area: 210.3, updated: '2026-10-16T15:55:00Z' },
  { city: 'Bremen', population: 570000, area: 326.7, updated: '2026-10-25T01:25:00Z' },
  { city: 'Dresden', population: 560000, area: 328.8, updated: '2026-10-15T19:35:00Z' },
  { city: 'Hannover', population: 540000, area: 204.1, updated: '2026-10-14T07:50:00Z' },
];

const notes = (part: string, keys: readonly string[]): string[] =>
  keys.map(key => `styleguide.display.notes.${part}.${key}`);

/** Components: card, list, table, badge, chip, avatar and the display of dates, times and numbers (R-22-05). */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Avatar,
    Badge,
    Button,
    Card,
    PostCard,
    Chip,
    EmptyState,
    FormatDate,
    FormatNumber,
    List,
    StyleguideNotes,
    StyleguideSection,
    Table,
    TranslocoPipe,
  ],
  selector: 'bx-styleguide-display',
  styleUrls: ['../styleguide-table.scss', './styleguide-display.scss'],
  templateUrl: './styleguide-display.html',
})
export class StyleguideDisplay {
  protected readonly locale = injectLocale();
  protected readonly tones: readonly BadgeTone[] = [
    'neutral',
    'success',
    'warning',
    'error',
    'info',
  ];
  protected readonly sizes = ['sm', 'md', 'lg'] as const;
  protected readonly people = ['Ada Lovelace', 'Grace Hopper', 'Linus'] as const;
  /** A tiny picture as a data address, so the example needs no file and no request. */
  protected readonly picture =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'%3E%3Crect width='40' height='40' fill='teal'/%3E%3Ccircle cx='20' cy='15' r='7' fill='white'/%3E%3Cpath d='M6 40a14 14 0 0 1 28 0z' fill='white'/%3E%3C/svg%3E";
  /** A picture that cannot be decoded: the avatar falls back to the initials. */
  protected readonly broken = 'data:image/png;base64,AAAA';
  protected readonly chips = signal(['red', 'green', 'blue']);

  protected readonly rows = CITY_ROWS;
  protected readonly short = CITY_ROWS.slice(0, 4);
  protected readonly total = {
    population: this.short.reduce((sum, row) => sum + Number(row['population']), 0),
    area: this.short.reduce((sum, row) => sum + Number(row['area']), 0),
  };
  protected readonly none: readonly TableRow[] = [];
  protected readonly example = FORMAT_EXAMPLE;
  /** Date, time, number, percent and wait of the fixed example, written by each of the seven languages. */
  protected readonly formats = SUPPORTED_LOCALES.map(locale => ({
    locale,
    name: LANGUAGE_NAMES[locale],
    date: formatTimestamp(FORMAT_EXAMPLE.timestamp, locale, 'date'),
    time: formatTimestamp(FORMAT_EXAMPLE.timestamp, locale, 'time'),
    number: formatNumber(FORMAT_EXAMPLE.number, locale),
    percent: formatNumber(0.655, locale, { style: 'percent', maximumFractionDigits: 1 }),
    wait: formatDuration(FORMAT_EXAMPLE.wait, locale),
  }));

  protected readonly cityColumns = computed<readonly TableColumn[]>(() => {
    const labels = this.labels();

    return [
      { key: 'city', label: labels.city, sortable: true },
      { key: 'population', label: labels.population, type: 'number', sortable: true },
      { key: 'area', label: labels.area, type: 'number', sortable: true },
      { key: 'updated', label: labels.updated, type: 'date', sortable: true },
    ];
  });
  protected readonly workColumns = computed<readonly TableColumn[]>(() => [
    { key: 'title', label: this.labels().city, detailKey: 'detail', mutedKey: 'muted' },
    { key: 'nearby', label: this.labels().nearby, wide: true },
    { key: 'state', label: this.workHeading().title, type: 'badge', toneKey: 'tone' },
  ]);
  protected readonly workRows = computed<readonly TableRow[]>(() => [
    {
      title: 'Dormagen',
      detail: 'Hamburg · Köln · Düsseldorf',
      nearby: 'Köln, Düsseldorf',
      state: this.workState().info,
      tone: 'info',
      emphasis: 1,
      muted: 0,
    },
    {
      title: 'Hamburg',
      muted: 1,
      detail: 'Dormagen · Köln · Düsseldorf',
      nearby: 'Lübeck, Norderstedt, Pinneberg',
      state: '',
      tone: 'neutral',
      emphasis: 0,
    },
  ]);
  private readonly workHeading = injectScopedTexts('display.status', ['title']);
  private readonly workState = injectScopedTexts('display.status.tones', ['info']);

  protected readonly plainColumns = computed<readonly TableColumn[]>(() =>
    this.cityColumns().map(({ sortable: _sortable, ...column }) => column),
  );

  protected readonly cardNotes = notes('card', [
    'heading',
    'actions',
    'order',
    'listSemantics',
    'listEmpty',
  ]);
  protected readonly tableNotes = notes('table', ['caption', 'sort', 'filter', 'paging', 'scroll']);
  protected readonly statusNotes = notes('status', ['text', 'chip', 'avatar']);
  protected readonly formatNotes = notes('format', ['zone', 'clock', 'live']);
  protected readonly cardCode = `<bx-card icon="info" heading="Opening hours" [level]="3">
  Monday to Friday, 9:00 to 17:00.
  <bx-button actions variant="secondary" size="sm">Book a visit</bx-button>
</bx-card>

<bx-list label="Latest messages" [items]="[
  { title: 'Welcome', text: 'First steps', icon: 'info', meta: '25.10.2026' },
]" />`;
  protected readonly postCardCode = `<!-- PostCard is exported from @basic/pages-default/blog. -->
<bx-post-card [heading]="post.title" [href]="post.path" [excerpt]="post.excerpt"
  [media]="post.teaserMedia" [publishedAt]="post.publishedAt" />
<bx-post-card [heading]="post.title" [href]="post.path" [excerpt]="post.excerpt"
  surface="filled" padding="spacious" excerptTone="secondary" />`;
  protected readonly tableCode = `<bx-table
  caption="Cities"
  [columns]="[
    { key: 'city', label: 'City', sortable: true },
    { key: 'population', label: 'Population', type: 'number', sortable: true },
    { key: 'updated', label: 'Updated', type: 'date', sortable: true },
  ]"
  [rows]="rows"
  [filterable]="true"
  [pageSize]="5"
  [striped]="true"
  [footer]="{ city: 'Total', population: 8000000 }"
/>

<bx-table caption="Worklist" [cards]="true" [striped]="true" emphasisKey="new" [columns]="[
  { key: 'title', label: 'Request', detailKey: 'snippet' },
  { key: 'assignee', label: 'Assigned to', mutedKey: 'unassigned', wide: true, hideEmptyOnCard: true },
  { key: 'state', label: 'State', type: 'badge', toneKey: 'tone' }
]" [rows]="[
  { title: 'Question', snippet: 'First line', assignee: 'Nobody', unassigned: 1, state: 'New', tone: 'info', new: 1 }
]" />`;
  protected readonly statusCode = `<bx-badge tone="success">Active</bx-badge>
<bx-chip label="Topics" href="./" />
<bx-chip label="Topics" href="./" [count]="12" />
<bx-chip label="Topics" href="./" [count]="12" [current]="true" />
<bx-chip label="Dormagen" [removable]="true" (removed)="remove('Dormagen')" />
<bx-avatar name="Ada Lovelace" />
<bx-avatar name="Ada Lovelace" src="/avatars/ada.png" size="lg" />`;
  protected readonly formatCode = `<time [attr.datetime]="published">{{ published | bxDate }}</time>
<time [attr.datetime]="published">{{ published | bxDate: 'date' }}</time>
{{ 1234567.89 | bxNumber }}
{{ 0.655 | bxNumber: { style: 'percent' } }}

// provide the time zone of the settings once (default Europe/Berlin)
{ provide: TIMEZONE, useValue: settings.timezone }`;

  private readonly labels = injectScopedTexts('display.table.columns', [
    'city',
    'population',
    'area',
    'updated',
    'nearby',
  ]);

  protected remove(chip: string): void {
    this.chips.update(chips => chips.filter(item => item !== chip));
  }

  protected resetChips(): void {
    this.chips.set(['red', 'green', 'blue']);
  }
}
