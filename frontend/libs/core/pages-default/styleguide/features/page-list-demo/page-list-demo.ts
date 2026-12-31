import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  signal,
  viewChild,
  computed,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ContentAdministrationApi, EditorPagesApi, PageAdministrationApi } from '@basic/api';
import { Button } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { PageLifecycle } from '@basic/contexts/content/editor';
import { PageCreateDialog } from '@basic/contexts/content/list';
import { provideTranslocoScope, TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { of } from 'rxjs';

import { ADMIN } from '../../../../features/admin-language/admin-translation-loader';
import { ListLanguageStates } from '../../../../features/admin-layout/list-language-states/list-language-states';
import { ListSelectAll } from '../../../../features/admin-layout/list-toolbar/list-select-all/list-select-all';
import {
  type ListAction,
  ListToolbar,
  REMOVES,
} from '../../../../features/admin-layout/list-toolbar/list-toolbar';
import { STYLEGUIDE_SCOPE } from '../../styleguide-texts';

/** Fixtures are confined to the guide; the examples never read or change editorial records. */
@Component({
  selector: 'bx-page-list-demo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Button,
    ListLanguageStates,
    ListSelectAll,
    ListToolbar,
    PageCreateDialog,
    PageLifecycle,
    TranslocoPipe,
  ],
  providers: [
    {
      provide: ContentAdministrationApi,
      useValue: {
        change: () => of({ id: 'guide', changed: true, reason: null }),
        trashCheck: () => of({ usedOnCount: 2, usedOn: [] }),
      },
    },
    provideTranslocoScope(STYLEGUIDE_SCOPE, { scope: 'admin', loader: ADMIN }),
    {
      provide: AdminSession,
      useValue: { can: () => true, me: () => ({ id: 'guide' }), generation: signal(1) },
    },
    {
      provide: PageAdministrationApi,
      useValue: { change: () => of({ id: 'guide', changed: true, reason: null }) },
    },
    {
      provide: EditorPagesApi,
      useValue: {
        choices: () => of({ pageTypes: ['page', 'post', 'listing'], items: [] }),
        roots: () =>
          of({ items: [{ key: 'nav:main', purpose: 'navigation', labels: { en: 'Menu' } }] }),
        structure: () => of({ items: [], pages: [] }),
      },
    },
  ],
  templateUrl: './page-list-demo.html',
  styleUrl: './page-list-demo.scss',
})
export class PageListDemo {
  public readonly kind = input<'page' | 'content'>('page');
  protected readonly languageStates = [
    { locale: 'de' as const, state: 'published' as const, unpublishedChanges: false },
    { locale: 'en' as const, state: 'published' as const, unpublishedChanges: true },
    { locale: 'fr' as const, state: 'draft' as const, unpublishedChanges: false },
  ];
  protected readonly selected = signal<readonly string[]>(['guide']);
  protected readonly create = viewChild.required(PageCreateDialog);
  protected readonly lifecycle = viewChild.required(PageLifecycle);
  private readonly text = inject(TranslocoService);
  private readonly lang = toSignal(this.text.events$);
  protected readonly actions = computed((): readonly ListAction[] => {
    this.lang();
    return [{ id: 'trash', label: this.text.translate('admin.blog.trash.move'), ...REMOVES }];
  });
  protected readonly result = {
    counts: { changed: 1, skipped: 1, unchanged: 0, failed: 0, unknown: 0 },
    rows: [{ id: 'guide', label: 'Example', outcome: 'skipped' as const, reason: 'conflict' }],
  };
  protected trash(): void {
    this.lifecycle().prepare(
      {
        id: 'guide',
        version: 1,
        title: this.text.translate('admin.page.list.home'),
        home: true,
        hasDescendants: true,
      },
      'trash',
    );
  }
}
