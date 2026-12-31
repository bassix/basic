import { DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  Injector,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  type ApiError,
  ContentPublicationApi,
  MediaAdminApi,
  PagePublicationApi,
  type PublicationCheck,
  type PublicationReference,
  type ReferenceState,
  type ReleaseMedia,
  toApiError,
} from '@basic/api';
import {
  AdminSaveRecovery,
  type AdminSaveRecoveryState,
  Alert,
  Badge,
  type BadgeTone,
  Button,
  Dialog,
  Drawer,
  ErrorState,
  Icon,
  RateLimitNotice,
  RefusalNotice,
  Spinner,
  UniqueId,
} from '@basic/components';
import {
  type MediaAsset,
  MediaDetail,
  mediaLabel,
  mediaSourceSet,
  mediaThumbnail,
} from '@basic/contexts/media';
import {
  DEFAULT_LOCALE,
  isLocale,
  LANGUAGE_NAMES,
  type Locale,
  SUPPORTED_LOCALES,
} from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { placementError } from '../placement-error';
import { publicationReferences } from '../publication-references';

const TONES: Readonly<Record<ReferenceState, BadgeTone>> = {
  releasable: 'neutral',
  alt_missing: 'warning',
  not_ready: 'info',
  failed: 'error',
  missing: 'error',
};

/** Known reasons only: scheduler codes and write refusals must never become visible enum values. */
export function publicationFailureReason(code: string): string {
  const reason = code === 'missing' ? 'not_found' : code;
  return `admin.publishDialog.images.reason.${
    ['alt_missing', 'not_ready', 'failed', 'not_found', 'version_conflict', 'invalid'].includes(
      reason,
    )
      ? reason
      : 'invalid'
  }`;
}

export function publicationUses(
  row: PublicationReference,
  text: TranslocoService,
  page: boolean,
): string {
  const places = row.usedIn.some(use => use.place === 'teaser')
    ? [text.translate('admin.blog.image')]
    : [];
  const languages = [
    ...new Set(
      row.usedIn.flatMap(use =>
        use.locale === undefined || (page && use.place === 'teaser')
          ? []
          : [LANGUAGE_NAMES[use.locale]],
      ),
    ),
  ];
  if (languages.length > 0)
    places.push(
      text.translate(
        page && row.usedIn.some(use => use.place === 'block')
          ? 'admin.publishDialog.images.use.block'
          : 'admin.publishDialog.images.use.text',
        {
          languages: languages.join(', '),
        },
      ),
    );
  return places.join(' · ');
}

/** Shared confirmation; the host owns its write, success feedback and content conflict handling. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Alert,
    AdminSaveRecovery,
    Badge,
    Button,
    Dialog,
    Drawer,
    ErrorState,
    Icon,
    MediaDetail,
    RateLimitNotice,
    Spinner,
    TranslocoPipe,
  ],
  selector: 'bx-publish-dialog',
  templateUrl: './publish-dialog.html',
  styleUrl: './publish-dialog.scss',
})
export class PublishDialog {
  public readonly contentId = input.required<string>();
  public readonly title = input.required<string>();
  public readonly locale = input<Locale>();
  public readonly entity = input<'content' | 'page'>('content');
  public readonly locales = input<readonly Locale[]>([]);
  public readonly mode = input<'publish' | 'schedule' | 'save'>('publish');
  public readonly date = input('');
  public readonly publishFrom = input<string | null>(null);
  public readonly notice = input<{
    readonly key: string;
    readonly params: Record<string, unknown>;
  } | null>(null);
  public readonly contextLoading = input(false);
  public readonly blogPost = input(false);
  protected readonly listingError = signal('');
  public readonly fromList = input(false);
  public readonly permissions = input.required<readonly string[]>();
  public readonly submit = input.required<(items: readonly ReleaseMedia[]) => Promise<unknown>>();
  public readonly saveFailure = input<AdminSaveRecoveryState>();
  public readonly closed = output<void>();
  public readonly checked = output<PublicationCheck>();
  /** A page schedule elapsed while its confirmation was open; emitted before closed so the host retains the field. */
  public readonly invalidSchedule = output<void>();
  private scheduleInvalid = false;
  public readonly completed = output<number>();
  public readonly conflicted = output<ApiError>();
  public readonly showInContent = output<PublicationReference>();
  public readonly loading = signal(false);
  public readonly open = signal(false);
  private readonly announcing = signal(true);
  protected readonly announcement = computed(() => (this.announcing() ? this.summary() : ''));
  protected readonly inventory = signal<PublicationCheck | null>(null);
  protected readonly checkingFailed = signal(false);
  protected readonly changed = signal(false);
  protected readonly failed = signal(false);
  protected readonly forbidden = signal(false);
  protected readonly retryAfter = signal<number | null>(null);
  protected readonly editing = signal<MediaAsset | null>(null);
  protected readonly drawerOpen = signal(false);
  protected readonly detail = viewChild(MediaDetail);
  protected readonly mayCloseDrawer = (): boolean | Promise<boolean> =>
    this.detail()?.canLeave() ?? true;
  protected readonly uid = inject(UniqueId).next('publish-images');
  protected readonly mayClose = (): boolean => !this.loading();
  private readonly api = inject(ContentPublicationApi);
  private saveReferences: readonly PublicationReference[] | undefined;
  private readonly document = inject(DOCUMENT);
  private opener: HTMLElement | null = null;
  private selectedReference: PublicationReference | null = null;
  private readonly text = inject(TranslocoService);
  private readonly refusal = inject(RefusalNotice);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private readonly destroy = inject(DestroyRef);
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  protected readonly thumbnail = mediaThumbnail;
  protected readonly sourceSet = mediaSourceSet;
  protected readonly tones = TONES;
  protected readonly rows = computed(() =>
    (this.inventory()?.references ?? []).map(row =>
      row.asset?.trashed ? { ...row, state: 'missing' as const } : row,
    ),
  );
  protected readonly needsFix = computed(
    () => this.rows().filter(row => row.state !== 'releasable').length,
  );
  protected readonly noPermission = computed(
    () =>
      this.rows().length > 0 && (!this.permissions().includes('media.publish') || this.forbidden()),
  );
  protected readonly publicationLanguages = computed(() => {
    const locale = this.locale();
    return this.languageNames(locale === undefined ? this.locales() : [locale]);
  });
  protected readonly sharedContents = computed(() =>
    this.entity() === 'page' ? (this.inventory()?.sharedContents ?? []) : [],
  );
  protected readonly sharedPageCount = computed(
    () =>
      new Set(this.sharedContents().flatMap(content => content.pages.map(page => page.pageId)))
        .size,
  );
  protected readonly pageReasons = computed(() =>
    this.entity() === 'page' && this.inventory()?.blocked?.length
      ? ['admin.page.editor.publish.needsContent']
      : [],
  );
  protected readonly blocked = computed(
    () =>
      this.loading() ||
      this.contextLoading() ||
      this.checkingFailed() ||
      this.retryAfter() !== null ||
      this.noPermission() ||
      this.needsFix() > 0 ||
      this.pageReasons().length > 0 ||
      this.inventory()?.truncated === true,
  );
  private readonly language = toSignal(this.text.langChanges$);
  protected readonly uiLocale = computed(() => {
    const locale = this.language() ?? this.text.getActiveLang();
    return isLocale(locale) ? locale : DEFAULT_LOCALE;
  });
  protected heading(): string {
    this.uiLocale();
    const language = this.locale();
    return this.text.translate(
      this.mode() === 'save'
        ? 'admin.publishDialog.heading.save'
        : language === undefined
          ? this.mode() === 'schedule'
            ? 'admin.publishDialog.heading.schedule'
            : 'admin.pages.area.publication.publishHeading'
          : this.mode() === 'schedule'
            ? 'admin.publishDialog.heading.languageSchedule'
            : 'admin.publishDialog.heading.language',
      { title: this.title(), language: language === undefined ? '' : LANGUAGE_NAMES[language] },
    );
  }
  protected readonly roles = computed(() => {
    const catalogue = this.text.getTranslation(this.uiLocale());
    return (
      (this.inventory()?.releasableBy ?? [])
        .filter(role => /^ROLE_[A-Z_]+$/.test(role))
        .filter(role => typeof catalogue[`admin.users.profile.${role}`] === 'string')
        .map(role => this.text.translate(`admin.users.profile.${role}`))
        .filter(label => !label.startsWith('admin.users.profile.'))
        .join(', ') || this.text.translate('admin.publishDialog.forbidden.rolesFallback')
    );
  });

  constructor() {
    this.destroy.onDestroy(() => clearTimeout(this.retryTimer));
  }
  /** Fetch before opening so the trigger owns loading and the complete inventory enters together. */
  public async show(
    example?: PublicationCheck,
    opener?: HTMLElement | null,
    saveReferences?: readonly PublicationReference[],
  ): Promise<void> {
    if (this.loading()) return;
    const active = this.document.activeElement;
    this.opener = opener ?? (active instanceof HTMLElement ? active : null);
    this.selectedReference = null;
    this.scheduleInvalid = false;
    this.saveReferences = saveReferences;
    this.announcing.set(false);
    this.inventory.set(example ?? null);
    if (example !== undefined) this.checked.emit(example);
    this.changed.set(false);
    this.listingError.set('');
    this.failed.set(false);
    this.forbidden.set(false);
    this.checkingFailed.set(false);
    this.retryAfter.set(null);
    if (example === undefined) await this.check(false);
    if (!this.destroy.destroyed) {
      this.open.set(true);
      this.announcing.set(true);
    }
  }
  protected async check(refresh = true): Promise<void> {
    if (this.loading() || this.retryAfter() !== null) return;
    this.loading.set(true);
    this.announcing.set(false);
    this.checkingFailed.set(false);
    try {
      const inventory = await firstValueFrom(
        (this.entity() === 'page'
          ? this.injector.get(PagePublicationApi).publicationCheck(this.contentId(), this.locale())
          : this.api.publicationCheck(this.contentId(), this.locale())
        ).pipe(takeUntilDestroyed(this.destroy)),
      );
      // A live save can reference images that are not in the stored content yet.
      if (this.saveReferences !== undefined) {
        if (refresh && this.permissions().includes('media.read')) {
          this.saveReferences = (
            await Promise.all(
              this.saveReferences.map(async row => {
                const asset = await firstValueFrom(
                  this.injector
                    .get(MediaAdminApi)
                    .get(row.id)
                    .pipe(takeUntilDestroyed(this.destroy)),
                );
                if (!asset.trashed && asset.releaseState === 'public') return [];
                const state: ReferenceState = asset.trashed
                  ? 'missing'
                  : asset.status === 'failed'
                    ? 'failed'
                    : asset.status !== 'ready'
                      ? 'not_ready'
                      : SUPPORTED_LOCALES.some(locale => (asset.alt[locale] ?? '').trim())
                        ? 'releasable'
                        : 'alt_missing';
                return [{ ...row, asset, version: asset.version, state }];
              }),
            )
          ).flat();
        }
        this.inventory.set({ ...inventory, references: this.saveReferences });
      } else {
        const references = this.permissions().includes('media.read')
          ? await Promise.all(
              inventory.references.map(async row => {
                if (row.state !== 'missing') return row;
                try {
                  const asset = await firstValueFrom(
                    this.injector
                      .get(MediaAdminApi)
                      .get(row.id)
                      .pipe(takeUntilDestroyed(this.destroy)),
                  );
                  return asset.trashed ? { ...row, asset, version: asset.version } : row;
                } catch {
                  return row;
                }
              }),
            )
          : inventory.references;
        this.inventory.set({ ...inventory, references });
      }
      const checked = this.inventory();
      if (checked !== null) this.checked.emit(checked);
    } catch (error) {
      if (!this.destroy.destroyed) {
        const problem = toApiError(error);
        if (problem.status === 429) this.rateLimit(problem.retryAfter ?? 60);
        else this.checkingFailed.set(true);
      }
    } finally {
      this.loading.set(false);
      this.announcing.set(true);
    }
  }
  protected summary(): string {
    if (this.inventory() === null || this.checkingFailed()) return '';
    if (this.rows().length === 0)
      return this.changed() || this.saveReferences !== undefined
        ? this.text.translate('admin.publishDialog.allReleased')
        : '';
    const count = this.needsFix();
    if (count === 0)
      return this.text.translate(
        this.plural(
          this.mode() === 'schedule' ? 'images.scheduleSummary' : 'images.summary',
          this.rows().length,
        ),
        { count: this.rows().length },
      );
    return this.text.translate('admin.publishDialog.needFix.summary', {
      heading: this.text.translate<string>(this.plural('needFix.heading', count), { count }),
      reasons: this.rows()
        .filter(row => row.state !== 'releasable')
        .map(row => `${this.name(row)}: ${this.text.translate(this.reason(row))}`)
        .join(' '),
    });
  }
  protected languageNames(locales: readonly Locale[]): string {
    return [...new Set(locales)].map(locale => LANGUAGE_NAMES[locale]).join(', ');
  }
  protected plural(key: string, count: number): string {
    return `admin.publishDialog.${key}.${new Intl.PluralRules(this.uiLocale()).select(count)}`;
  }
  protected name(row: PublicationReference): string {
    return row.asset === null
      ? this.text.translate(
          row.state === 'missing' ? 'admin.publishDialog.images.missingName' : 'media.untitled',
        )
      : mediaLabel(row.asset, this.uiLocale(), DEFAULT_LOCALE) ||
          this.text.translate('media.untitled');
  }
  /**
   * The name this release gives the image in its public address, or the one it already has. Only for a row that will
   * be released and whose details the operator may read; the rule is the server's, and the release sends the name.
   */
  protected fileName(row: PublicationReference): string {
    return row.state === 'releasable'
      ? (row.asset?.publicName ?? row.asset?.publicNameSuggestion ?? '')
      : '';
  }
  /**
   * The name the dialog sends for an image that has none: the one its row shows. The server derives no name, at once
   * or when a schedule runs, so what is stored is what was seen here.
   */
  private shownName(row: PublicationReference): { readonly name?: string } {
    const name = this.fileName(row);
    return row.asset?.publicName || name === '' ? {} : { name };
  }
  protected uses(row: PublicationReference): string {
    return publicationUses(row, this.text, this.entity() === 'page');
  }
  protected state(row: PublicationReference): string {
    if (row.asset?.trashed) return 'media.trash.state';
    return row.state === 'releasable'
      ? 'media.protectedPreview'
      : row.state === 'not_ready'
        ? 'media.status.processing'
        : row.state === 'failed'
          ? 'media.status.failed'
          : `admin.publishDialog.images.state.${row.state}`;
  }
  protected reason(row: PublicationReference): string {
    if (row.asset?.trashed) return 'media.trash.reference';
    return row.state === 'alt_missing' && !this.permissions().includes('media.update')
      ? 'admin.publishDialog.images.reason.alt_missing_readonly'
      : publicationFailureReason(row.state);
  }
  protected action(row: PublicationReference): string {
    if (this.fromList()) return 'admin.publishDialog.action.openContent';
    if (row.asset?.trashed) return 'admin.publishDialog.action.showInContent';
    if (this.noPermission()) return 'admin.publishDialog.action.showInContent';
    if (
      row.asset !== null &&
      this.permissions().includes('media.read') &&
      (row.state !== 'alt_missing' || this.permissions().includes('media.update'))
    )
      return row.state === 'alt_missing'
        ? 'admin.publishDialog.action.addAlt'
        : 'media.viewer.details';
    return 'admin.publishDialog.action.showInContent';
  }
  protected rowAction(row: PublicationReference): void {
    if (
      !this.fromList() &&
      row.asset !== null &&
      this.action(row) !== 'admin.publishDialog.action.showInContent'
    ) {
      this.editing.set(row.asset);
      this.drawerOpen.set(true);
    } else {
      this.selectedReference = row;
      this.open.set(false);
    }
  }
  protected onClosed(): void {
    if (this.opener?.isConnected) this.opener.focus();
    const selected = this.selectedReference;
    this.selectedReference = null;
    if (this.scheduleInvalid) {
      this.scheduleInvalid = false;
      this.invalidSchedule.emit();
    }
    this.closed.emit();
    if (selected !== null) this.showInContent.emit(selected);
  }
  protected closeDrawer(): void {
    this.drawerOpen.set(false);
    this.editing.set(null);
  }
  protected async detailSaved(): Promise<void> {
    this.drawerOpen.set(false);
    this.editing.set(null);
    await this.check();
  }
  public async confirm(): Promise<void> {
    if (this.blocked() || this.inventory() === null) return;
    const items = this.rows().flatMap(row =>
      row.state !== 'releasable' || row.version === null
        ? []
        : [{ id: row.id, version: row.version, ...this.shownName(row) }],
    );
    this.loading.set(true);
    this.announcing.set(false);
    this.listingError.set('');
    this.failed.set(false);
    try {
      await this.submit()(items);
      this.open.set(false);
      this.completed.emit(items.length);
    } catch (error) {
      if (this.destroy.destroyed) return;
      if (this.saveFailure()?.told()) return;
      const problem = toApiError(error);
      const references =
        problem.status === 422 ? publicationReferences(problem.references) : undefined;
      if (
        this.entity() === 'page' &&
        this.mode() === 'schedule' &&
        problem.status === 422 &&
        problem.violations.some(
          violation => violation.field === 'publishAt' && violation.code === 'not_in_future',
        )
      ) {
        this.scheduleInvalid = true;
        this.open.set(false);
      } else if (problem.status === 409) {
        this.open.set(false);
        this.conflicted.emit(problem);
      } else if (references !== undefined) {
        if (this.saveReferences !== undefined) this.saveReferences = references;
        this.inventory.update(value => (value === null ? null : { ...value, references }));
        this.changed.set(true);
        afterNextRender(() => this.host.querySelector<HTMLElement>('.needs-fix button')?.focus(), {
          injector: this.injector,
        });
      } else if (problem.status === 403 && this.rows().length > 0) this.forbidden.set(true);
      else if (problem.status === 429) this.rateLimit(problem.retryAfter ?? 60);
      else {
        const message = this.refusal.take(error) ?? placementError(problem);
        if (message) this.listingError.set(message);
        else this.failed.set(true);
      }
    } finally {
      this.loading.set(false);
      if (this.open()) this.announcing.set(true);
    }
  }
  private rateLimit(seconds: number): void {
    clearTimeout(this.retryTimer);
    this.retryAfter.set(seconds);
    this.retryTimer = setTimeout(
      () => {
        this.retryAfter.set(null);
        if (this.inventory() === null) void this.check();
      },
      Math.min(seconds * 1000, 2_147_483_647),
    );
  }
}
