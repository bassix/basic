import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { rxResource, takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { AdminContentApi, AdminNavigationApi, type ContentPlacement, toApiError } from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Button,
  Dialog,
  FormFieldWrapper,
  RefusalNotice,
  Select,
  Skeleton,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, type Observable } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { placementError } from '../publication/placement-error';

import {
  pickLabel,
  placementPath,
  placementUrl,
  proposedUrl,
  publishedButUnplaced,
} from './content-data';
import { parentOptions, positionOptions } from './placement-data';

/**
 * "Where does this appear?" of the content editor (issue 934): placements as removable chips with their address and
 * "Place in structure…". It reuses the structure write path, so address changes need the same confirmation.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminSaveRecovery,
    Alert,
    Button,
    Dialog,
    FormFieldWrapper,
    RouterLink,
    Select,
    Skeleton,
    TranslocoPipe,
  ],
  selector: 'bx-content-placements',
  styleUrl: './content-placements.scss',
  templateUrl: './content-placements.html',
})
export class ContentPlacements {
  protected readonly saveFailure = new AdminSaveFailure();
  /** The saved content; empty while a new content has not been saved yet. */
  public readonly contentId = input<string | null>(null);
  /** Changes whenever the content was saved or published, so the state shown here is read again. */
  public readonly stateKey = input<unknown>(null);
  public readonly changed = output<void>();
  private readonly api = inject(AdminContentApi);
  private readonly structure = inject(AdminNavigationApi);
  private readonly refusal = inject(RefusalNotice);
  private readonly text = inject(TranslocoService);
  private readonly lang = toSignal(this.text.langChanges$);
  private readonly destroy = inject(DestroyRef);
  protected readonly session = inject(AdminSession);
  private readonly version = signal(0);
  protected readonly item = rxResource({
    params: () => {
      const id = this.contentId();
      return id !== null && this.session.can('blog.read')
        ? { id, version: this.version(), key: this.stateKey() }
        : undefined;
    },
    stream: ({ params }) => this.api.get(params.id),
  });
  public readonly placePost =
    input.required<(id: string, listing: string) => Observable<unknown>>();
  protected readonly choices = computed(() =>
    this.item.hasValue() && this.session.can('blog.publish') && !this.item.value().trashed
      ? this.item.value().blogListings
      : undefined,
  );
  protected readonly options = computed(() =>
    (this.choices() ?? []).map((row, index) => ({
      value: row.id,
      label: row.labels
        ? pickLabel(row.labels, this.locale())
        : this.translate('admin.pages.area.blogListing') + ' ' + (index + 1),
    })),
  );
  private readonly selection = linkedSignal(() => ({ id: this.contentId(), value: '' }));
  public readonly listingId = computed(() => {
    const choices = this.choices();
    if (!choices?.length || choices.every(row => row.selected)) return undefined;
    return (
      choices.find(row => row.id === this.selection().value)?.id ??
      choices.find(row => row.selected)?.id ??
      choices[0]?.id
    );
  });
  protected selectListing(value: string): void {
    this.selection.set({ id: this.contentId(), value });
  }
  protected readonly waiting = computed(() =>
    this.choices()?.some(
      row => (this.listingId() ? row.id === this.listingId() : row.selected) && !row.published,
    ),
  );
  protected async showInBlog(): Promise<void> {
    const id = this.contentId();
    const listing = this.listingId();
    if (!id || !listing || this.busy() || !this.canShow()) return;
    await this.run(async () => {
      await firstValueFrom(
        adminMutation(this.placePost()(id, listing), 'outcome').pipe(
          takeUntilDestroyed(this.destroy),
        ),
      );
      this.notice.set('admin.pages.area.placed');
      this.refresh();
    });
  }
  protected readonly canShow = computed(
    () =>
      this.item.hasValue() &&
      this.item.value().publicationState === 'published' &&
      (this.unplaced() ||
        this.choices()?.some(
          row => row.selected && row.id !== this.listingId() && !!this.listingId(),
        )),
  );
  protected readonly canPlace = computed(
    () => this.session.can('navigation.write') && this.session.can('blog.write'),
  );
  protected readonly places = computed(() =>
    (this.item.value()?.placements ?? []).map(place => ({
      place,
      path:
        place.hidden === true
          ? this.translate('admin.pages.area.hiddenPlacement')
          : placementPath(place, this.locale()),
      url: placementUrl(place, this.locale()),
    })),
  );
  protected readonly visiblePlaces = computed(() =>
    this.places().filter(
      row =>
        !(
          this.isPost() &&
          row.place.hidden &&
          (this.listings().length || this.choices()?.some(choice => choice.selected))
        ),
    ),
  );
  protected readonly listings = computed(() =>
    (this.item.value()?.appearsIn ?? []).map(row => ({
      id: row.pageId,
      name:
        row.hidden === true
          ? this.translate('admin.pages.area.hiddenPlacement')
          : pickLabel(row.labels, this.locale()),
    })),
  );
  protected readonly unplaced = computed(() => {
    const item = this.item.value();
    return item !== undefined && publishedButUnplaced(item);
  });
  /** Distinct Pages that show this content: editing or publishing it changes every one of them. */
  protected readonly sharedBy = computed(
    () => new Set((this.item.value()?.placements ?? []).flatMap(place => place.pageId ?? [])).size,
  );
  protected readonly isPost = computed(() => this.item.value()?.kind === 'post');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly errorPath = signal('');
  protected readonly notice = signal('');

  // the placement dialog
  protected readonly placing = signal(false);
  protected readonly root = signal('nav:main');
  protected readonly parent = signal('');
  protected readonly before = signal('');
  protected readonly roots = rxResource({
    params: () => (this.placing() ? true : undefined),
    stream: () => this.structure.roots(),
  });
  protected readonly target = rxResource({
    params: () => (this.placing() ? { root: this.root() } : undefined),
    stream: ({ params }) =>
      this.structure.get(params.root === 'nav:main' ? undefined : params.root),
  });
  protected readonly rootOptions = computed(() =>
    (this.roots.value()?.items ?? [])
      .filter(root => root.purpose === 'navigation')
      .map(root => ({ value: root.key, label: pickLabel(root.labels, this.locale()) })),
  );
  protected readonly parents = computed(() =>
    parentOptions(
      this.target.value()?.items ?? [],
      this.roots.value()?.items.find(root => root.key === this.root()),
      this.locale(),
      this.translate('admin.pages.area.topLevel'),
    ),
  );
  protected readonly positions = computed(() =>
    positionOptions(
      this.target.value()?.items ?? [],
      this.parent(),
      this.locale(),
      this.translate('admin.pages.area.positionLast'),
      this.translate('admin.pages.area.positionBefore'),
    ),
  );
  protected readonly preview = rxResource({
    params: () => {
      const item = this.item.value();
      if (!this.placing() || item === undefined || item.languages.length === 0) return undefined;
      const labels = Object.fromEntries(item.languages.map(row => [row.locale, row.title]));
      const slugs = Object.fromEntries(
        item.languages.map(row => [row.locale, { slug: row.slug, automatic: false }]),
      );
      return { labels, slugs, parent: this.parent() || null, root: this.root() };
    },
    stream: ({ params }) =>
      adminMutation(
        this.structure.previewPage(
          params.labels,
          params.slugs,
          params.parent,
          params.root === 'nav:main' ? undefined : params.root,
        ),
        'outcome',
      ),
  });
  protected readonly previewUrl = computed(() =>
    proposedUrl(this.preview.value()?.paths ?? {}, this.locale()),
  );
  protected readonly confirmPaths = signal(false);
  private answer: ((value: boolean) => void) | null = null;
  protected readonly removing = signal<ContentPlacement | null>(null);

  protected open(): void {
    this.error.set('');
    this.notice.set('');
    this.root.set('nav:main');
    this.parent.set('');
    this.before.set('');
    this.placing.set(true);
  }
  protected close(): void {
    if (!this.busy()) this.placing.set(false);
  }
  protected setRoot(value: string): void {
    this.root.set(value);
    this.parent.set('');
    this.before.set('');
  }
  protected setParent(value: string): void {
    this.parent.set(value);
    this.before.set('');
  }
  protected async place(): Promise<void> {
    const id = this.contentId();
    const state = this.target.value();
    if (id === null || state === undefined || this.busy()) return;
    const root = this.root() === 'nav:main' ? undefined : this.root();
    await this.run(
      async () => {
        await this.confirmed(confirm =>
          firstValueFrom(
            adminMutation(
              this.api.place(
                id,
                {
                  revision: state.revision,
                  routesRevision: state.routesRevision ?? '',
                  confirmPaths: confirm,
                  parentId: this.parent() || null,
                  beforeId: this.before() || null,
                },
                root,
              ),
              { failure: this.saveFailure, retry: () => this.place() },
            ).pipe(takeUntilDestroyed(this.destroy)),
          ),
        );
        this.placing.set(false);
        this.notice.set('admin.pages.area.placed');
        this.refresh();
      },
      () => this.place(),
    );
  }
  protected async remove(): Promise<void> {
    const place = this.removing();
    const id = this.contentId();
    if (place === null || id === null || place.entryId === undefined || this.busy()) return;
    const root = place.root === 'nav:main' ? undefined : place.root;
    this.membershipConfirmed = false;
    await this.run(async () => {
      const state = await firstValueFrom(
        this.structure.get(root).pipe(takeUntilDestroyed(this.destroy)),
      );
      await this.confirmed(confirm =>
        firstValueFrom(
          adminMutation(
            this.api.unplace(
              id,
              place.entryId ?? '',
              state.revision,
              {
                routesRevision: state.routesRevision ?? '',
                confirmPaths: confirm,
                confirmMembershipRemoval: this.membershipConfirmed,
              },
              root,
            ),
            'outcome',
          ).pipe(takeUntilDestroyed(this.destroy)),
        ),
      );
      this.removing.set(null);
      this.notice.set('admin.pages.area.removed');
      this.refresh();
    });
  }
  protected readonly membershipAsk = signal(false);
  private membershipAnswer: ((value: boolean) => void) | null = null;
  private membershipConfirmed = false;
  protected decideMembership(value: boolean): void {
    this.membershipAnswer?.(value);
    this.membershipAnswer = null;
    this.membershipAsk.set(false);
  }
  protected decide(value: boolean): void {
    this.answer?.(value);
    this.answer = null;
    this.confirmPaths.set(false);
  }
  /** A change of published addresses is refused until the operator confirms it; then the same request repeats. */
  private async confirmed<T>(work: (confirm: boolean) => Promise<T>): Promise<T> {
    try {
      return await work(false);
    } catch (error: unknown) {
      const route = toApiError(error).pageRoute;
      if (route === 'membership_confirmation') {
        // the placement is the last one of a Page that sits in saved listing selections: ask before they are lost
        this.membershipAsk.set(true);
        const yes = await new Promise<boolean>(resolve => {
          this.membershipAnswer = resolve;
        });
        if (!yes) throw new DOMException('Removal canceled', 'AbortError');
        this.membershipConfirmed = true;
        return await this.confirmed(work);
      }
      if (route !== 'route_confirmation') throw error;
      this.confirmPaths.set(true);
      const yes = await new Promise<boolean>(resolve => {
        this.answer = resolve;
      });
      if (!yes) throw new DOMException('Placement canceled', 'AbortError');
      return work(true);
    }
  }
  private refresh(): void {
    this.version.update(value => value + 1);
    this.changed.emit();
  }
  private async run(action: () => Promise<void>, retrySave?: () => Promise<void>): Promise<void> {
    this.saveFailure.clear();
    this.busy.set(true);
    this.error.set('');
    try {
      await action();
    } catch (error: unknown) {
      if (this.saveFailure.told()) return;
      if (retrySave && this.saveFailure.capture(error, retrySave)) return;
      if (!(error instanceof Error && error.name === 'AbortError')) {
        const problem = toApiError(error);
        const message = this.refusal.take(error) ?? placementError(problem);
        if (message) {
          this.error.set(message);
          return;
        }
        this.errorPath.set(problem.routeConflict?.path ?? '');
        this.error.set(
          problem.pageRoute === 'route_collision' || problem.pageRoute === 'reserved_route'
            ? problem.routeConflict === undefined
              ? 'admin.pages.invalidUrl'
              : 'admin.pages.routeConflict'
            : problem.status === 409
              ? 'admin.navigation.conflict'
              : problem.status === 403
                ? 'admin.blog.forbidden'
                : 'admin.navigation.failed',
        );
      }
    } finally {
      this.busy.set(false);
    }
  }
  private locale(): Locale {
    const lang = this.lang();
    return isLocale(lang) ? lang : DEFAULT_LOCALE;
  }
  private translate(key: string): string {
    this.lang();
    return this.text.translate<string>(key);
  }
}
