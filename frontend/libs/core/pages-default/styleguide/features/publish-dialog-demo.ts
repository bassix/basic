import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import {
  type AdminLanguageState,
  ContentPublicationApi,
  PagePublicationApi,
  type PublicationCheck,
} from '@basic/api';
import { AccordionItem, Button } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { LanguageStrip, PublishDialog } from '@basic/contexts/content/publication';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTranslocoScope, TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { of } from 'rxjs';

import { ADMIN } from '../../../features/admin-language/admin-translation-loader';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

const READY: PublicationCheck = {
  references: [
    {
      id: '019a5ba0-0000-7000-8000-000000000099',
      version: 1,
      state: 'releasable',
      asset: null,
      usedIn: [{ place: 'teaser' }],
    },
  ],
  releasableBy: ['ROLE_ADMIN', 'ROLE_EDITORIAL'],
  limit: 200,
  truncated: false,
};

const PAGE_PERMISSIONS = [
  'page.read',
  'page.write',
  'page.publish',
  'page.language.manage',
  'media.publish',
];
const PAGE_CONTENTS = [{ contentId: 'guide-shared-content', version: 3 }];
function pageTransitions(state: AdminLanguageState['state']): AdminLanguageState['transitions'] {
  return state === 'published'
    ? ['published', 'scheduled', 'draft']
    : state === 'scheduled'
      ? ['published', 'draft']
      : state === 'draft'
        ? ['published', 'scheduled', 'not_planned']
        : ['draft'];
}
const PAGE_STATES: readonly AdminLanguageState[] = SUPPORTED_LOCALES.map(locale => ({
  locale,
  state:
    locale === 'en' || locale === 'de' ? 'published' : locale === 'fr' ? 'draft' : 'not_planned',
  version: 1,
  hasTranslation: ['en', 'de', 'fr'].includes(locale),
  publishAt: null,
  publishedAt: null,
  unpublishedChanges: locale === 'en' || locale === 'de',
  transitions: pageTransitions(
    locale === 'en' || locale === 'de' ? 'published' : locale === 'fr' ? 'draft' : 'not_planned',
  ),
}));

/** Confined to this guide instance: real strip/dialog templates, synthetic state and no server writes. */
function pagePublicationFixture(): Pick<
  PagePublicationApi,
  'list' | 'change' | 'publicationCheck'
> {
  const text = inject(TranslocoService);
  let languages = PAGE_STATES;
  return {
    list: () => of({ languages }),
    change: (_id, locale, change) => {
      languages = languages.map(row =>
        row.locale === locale
          ? {
              ...row,
              state: change.to,
              version: row.version + 1,
              unpublishedChanges: false,
              transitions: pageTransitions(change.to),
              publishAt: change.to === 'scheduled' ? (change.publishAt ?? null) : null,
            }
          : row,
      );
      return of({ languages });
    },
    publicationCheck: (_id, locale) =>
      of<PublicationCheck>({
        ...READY,
        references: [],
        pageVersion: 7,
        contentVersions: PAGE_CONTENTS,
        blocked: [],
        checkRevisions: Object.fromEntries(
          languages.map(row => [row.locale, (row.version % 16).toString(16).repeat(64)]),
        ),
        sharedContents:
          locale === undefined || locale === 'en' || locale === 'de'
            ? [
                {
                  contentId: 'guide-shared-content',
                  name: text.translate<string>('styleguide.features.contentSection.name'),
                  pages: [
                    {
                      pageId: 'guide-other',
                      title: text.translate<string>('styleguide.features.contentSection.otherPage'),
                      path: '/en/example',
                      publishedLanguages: ['en', 'de'],
                    },
                  ],
                },
              ]
            : [],
      }),
  };
}

/** Uses a local inventory, so exploring the confirmation never reads or publishes real content. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AccordionItem, Button, LanguageStrip, PublishDialog, TranslocoPipe],
  providers: [
    // A local scope replaces inherited scopes: the trigger needs styleguide, the confirmation needs admin.
    provideTranslocoScope(STYLEGUIDE_SCOPE, { scope: 'admin', loader: ADMIN }),
    { provide: ContentPublicationApi, useValue: { publicationCheck: () => of(READY) } },
    { provide: PagePublicationApi, useFactory: pagePublicationFixture },
    {
      provide: AdminSession,
      useValue: {
        can: (permission: string) => PAGE_PERMISSIONS.includes(permission),
        me: () => ({ permissions: PAGE_PERMISSIONS }),
      },
    },
  ],
  selector: 'bx-publish-dialog-demo',
  template: `@if (variant() === 'page') {
      <bx-accordion-item [heading]="'admin.languageStrip.heading' | transloco" [(open)]="pageOpen">
        @if (pageOpen()) {
          <bx-language-strip entity="page" contentId="guide-page" [pageTitle]="'styleguide.features.contentSection.thisPage' | transloco"
            [pageVersion]="7" [pageContents]="pageContents" [initialStates]="pageStates" />
        }
      </bx-accordion-item>
    } @else {
      <bx-button variant="secondary" (click)="dialog.show(example())">{{ 'styleguide.features.publishDialog.' + variant() | transloco }}</bx-button>
      <bx-publish-dialog #dialog contentId="demo" [title]="'styleguide.features.publishDialog.title' | transloco"
        [permissions]="variant() === 'forbidden' ? [] : ['media.publish']" [submit]="submit" />
    }`,
})
export class PublishDialogDemo {
  public readonly variant = input<'ready' | 'needsFix' | 'forbidden' | 'page'>('ready');
  protected readonly pageOpen = signal(false);
  protected readonly pageStates = PAGE_STATES;
  protected readonly pageContents = PAGE_CONTENTS;
  protected readonly submit = (): Promise<void> => Promise.resolve();
  protected example(): PublicationCheck {
    return this.variant() === 'needsFix'
      ? { ...READY, references: READY.references.map(row => ({ ...row, state: 'alt_missing' })) }
      : READY;
  }
}
