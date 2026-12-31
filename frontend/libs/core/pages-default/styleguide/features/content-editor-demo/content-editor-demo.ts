import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  type BlockTypeSchema,
  ContentPreviewApi,
  type EditorContentSummary,
  type EditorPageChoice,
  EditorPagesApi,
  MediaAdminApi,
  type PageBlock,
} from '@basic/api';
import { Badge, Button, Chip, Skeleton } from '@basic/components';
import {
  ContentBody,
  ContentPicker,
  ContentPreview,
  contentFingerprint,
  PageContentSection,
  type WorkingContent,
} from '@basic/contexts/content/editor';
import { PagePathConfirmation } from '@basic/features/admin-layout';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTranslocoScope, TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { of, throwError } from 'rxjs';

import { ADMIN } from '../../../../features/admin-language/admin-translation-loader';
import { STYLEGUIDE_SCOPE } from '../../styleguide-texts';

export const CONTENT_STAGES = ['closed', 'open', 'shared', 'changed'] as const;
const TYPES: readonly BlockTypeSchema[] = [
  {
    name: 'text',
    version: 1,
    project: false,
    fields: [{ name: 'text', kind: 'markdown', required: true, translated: true }],
  },
  // Guide-only schema/field example, not a registered production block. Section previews stay disabled.
  {
    name: 'x-page-reference',
    version: 1,
    project: true,
    fields: [{ name: 'href', kind: 'page', required: false, translated: false }],
  },
];

/** The provider is confined to the guide; the production picker still uses its ordinary read-only API. */
function fixtureApi(): Pick<
  EditorPagesApi,
  'contents' | 'choices' | 'selectedChoices' | 'preview'
> {
  const text = inject(TranslocoService);
  const pageChoices = (): readonly EditorPageChoice[] =>
    Array.from({ length: 26 }, (_, index) => ({
      id: `guide-page-${index + 1}`,
      labels: Object.fromEntries(
        SUPPORTED_LOCALES.map(locale => [
          locale,
          `${text.translate<string>('styleguide.features.contentSection.otherPage')} ${index + 1}`,
        ]),
      ),
      paths: Object.fromEntries(
        SUPPORTED_LOCALES.map(locale => [locale, `/${locale}/example-${index + 1}`]),
      ),
    }));
  return {
    preview: () => of({ contents: [{ blocks: [] }] }),
    choices: (search, page) => {
      const matches = pageChoices().filter(row =>
        Object.values(row.labels).some(label =>
          label.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
        ),
      );
      return of({
        items: matches.slice((page - 1) * 25, page * 25),
        total: matches.length,
        page,
        pages: Math.max(1, Math.ceil(matches.length / 25)),
      });
    },
    selectedChoices: ids => {
      const items = pageChoices().filter(row => ids.includes(row.id));
      return of({ items, total: items.length, page: 1, pages: 1 });
    },
    contents: (search, usage, page) => {
      const locale = SUPPORTED_LOCALES.find(value => value === text.getActiveLang()) ?? 'en';
      const rows: readonly EditorContentSummary[] = Array.from({ length: 26 }, (_, index) => ({
        id: `guide-content-${index}`,
        version: 1,
        name: `${text.translate<string>('styleguide.features.contentSection.name')} ${index + 1}`,
        type: 'section',
        blockTypes: ['text'],
        trashed: false,
        languages: [
          { locale, state: index % 2 === 0 ? 'published' : 'draft', unpublishedChanges: false },
        ],
        usedOnCount: index % 2,
        usedOn:
          index % 2
            ? [
                {
                  pageId: 'guide-other',
                  title: text.translate<string>('styleguide.features.contentSection.otherPage'),
                  type: 'page',
                  path: '/example',
                  publishedLanguages: [locale],
                },
              ]
            : [],
      }));
      const matches = rows.filter(
        row =>
          row.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()) &&
          (usage === '' || (usage === 'used' ? row.usedOnCount > 0 : row.usedOnCount === 0)),
      );
      return of({
        items: matches.slice((page - 1) * 25, page * 25),
        total: matches.length,
        page,
        pages: Math.ceil(matches.length / 25),
      });
    },
  };
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ContentPreview,
    PagePathConfirmation,
    Button,
    ContentPicker,
    ContentBody,
    Badge,
    Chip,
    PageContentSection,
    Skeleton,
    TranslocoPipe,
  ],
  providers: [
    provideTranslocoScope(STYLEGUIDE_SCOPE, { scope: 'admin', loader: ADMIN }),
    { provide: EditorPagesApi, useFactory: fixtureApi },
    { provide: ContentPreviewApi, useValue: { render: () => of({ blocks: [] }) } },
    {
      provide: MediaAdminApi,
      useValue: { get: () => throwError(() => new Error('The text fixture has no media.')) },
    },
  ],
  selector: 'bx-content-editor-demo',
  styleUrl: './content-editor-demo.scss',
  templateUrl: './content-editor-demo.html',
})
export class ContentEditorDemo {
  private readonly pathConfirmation = viewChild(PagePathConfirmation);
  protected showPathChanges(): void {
    void this.pathConfirmation()?.confirm([
      { locale: 'en', from: '/en/references', to: '/en/our-references' },
      { locale: 'de', from: '/de/referenzen', to: null },
    ]);
  }

  public readonly mode = input<'section' | 'picker' | 'body' | 'trash'>('section');
  public readonly variant = input<(typeof CONTENT_STAGES)[number]>('closed');
  private readonly text = inject(TranslocoService);
  private readonly loaded = toSignal(this.text.events$);
  private readonly active = toSignal(this.text.langChanges$, {
    initialValue: this.text.getActiveLang(),
  });
  protected readonly locale = computed<Locale>(
    () => SUPPORTED_LOCALES.find(locale => locale === this.active()) ?? 'en',
  );
  protected readonly types = TYPES;
  protected readonly permissions = ['page.write', 'content.write'];
  protected readonly expanded = linkedSignal(
    () => this.variant() === 'open' || this.variant() === 'shared',
  );
  protected readonly position = signal(1);
  protected readonly removed = signal(false);
  protected readonly pickerOpen = signal(false);
  protected readonly chosen = signal<EditorContentSummary | null>(null);
  protected readonly row = linkedSignal<WorkingContent>(() => {
    this.loaded();
    const locale = this.locale();
    const name = this.text.translate<string>('styleguide.features.contentSection.name');
    const block: PageBlock = {
      type: 'text',
      version: 1,
      shared: {},
      translations: {
        [locale]: { text: this.text.translate<string>('styleguide.features.contentSection.body') },
      },
      omittedIn: [],
    };
    const shared = this.variant() === 'shared' || this.variant() === 'changed';
    return {
      key: 'guide-section',
      contentId: 'guide-section',
      name,
      type: 'section',
      version: 1,
      blockTypes: ['text'],
      blocks: [block],
      position: 0,
      mode: 'existing',
      baseline: contentFingerprint(name, this.variant() === 'changed' ? [] : [block]),
      trashed: this.mode() === 'trash',
      languages: [{ locale, state: 'draft', unpublishedChanges: false }],
      usedOnCount: shared ? 2 : 1,
      usedOn: [
        {
          pageId: 'guide-here',
          title: this.text.translate<string>('styleguide.features.contentSection.thisPage'),
          type: 'page',
          path: '/example',
          publishedLanguages: [],
        },
        ...(shared
          ? [
              {
                pageId: 'guide-other',
                title: this.text.translate<string>('styleguide.features.contentSection.otherPage'),
                type: 'page',
                path: '/other',
                publishedLanguages: [locale],
              },
            ]
          : []),
      ],
    };
  });

  protected rename(name: string): void {
    this.row.update(row => ({ ...row, name }));
  }
  protected editBlocks(blocks: readonly PageBlock[]): void {
    this.row.update(row => ({ ...row, blocks }));
  }
  protected restore(): void {
    this.row.update(row => ({ ...row, trashed: false }));
  }

  protected makeCopy(): void {
    this.row.update(row => ({
      ...row,
      name: this.text.translate<string>('admin.content.copyName', { name: row.name }),
      mode: 'copy',
      usedOn: [],
      usedOnCount: 0,
    }));
  }
}
