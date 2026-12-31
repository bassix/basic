import { DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  Injector,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import {
  type AdminLanguageState,
  ApiError,
  ContentLanguagesApi,
  type LanguageStatus,
  type PageLanguageStateChange,
  PagePublicationApi,
  type PublicationCheck,
  type PublicationReference,
  type ReleaseMedia,
  toApiError,
} from '@basic/api';
import {
  Alert,
  Badge,
  type BadgeTone,
  Button,
  Dialog,
  FormFieldWrapper,
  Input,
  RefusalNotice,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage } from '@basic/features/admin-language';
import { formatDuration, LANGUAGE_NAMES } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { adminMutation } from '../../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { placementError } from '../placement-error';
import { publicationDateLabel, publicationTimestamp } from '../publication-time';
import { PublishDialog, publicationFailureReason } from '../publish-dialog/publish-dialog';

interface Pending {
  readonly locale: AdminLanguageState['locale'];
  readonly to: LanguageStatus;
}

export interface LanguagePublishResult {
  readonly published: readonly AdminLanguageState['locale'][];
  readonly failed: readonly {
    readonly locale: AdminLanguageState['locale'];
    /** A sentence; empty when nobody named a cause. */
    readonly reason: string;
  }[];
  readonly states: readonly AdminLanguageState[];
}

/** The one message of an editor whose text was saved and whose languages could not be published. */
export function unpublished(
  failed: LanguagePublishResult['failed'],
  text: TranslocoService,
): string {
  const languages = failed.map(row => LANGUAGE_NAMES[row.locale]).join(', ');
  const reasons = new Set(failed.map(row => row.reason));

  return [text.translate<string>('admin.contentPublish.failed', { languages }), ...reasons]
    .filter(Boolean)
    .join(' ');
}

const TONES: Readonly<Record<LanguageStatus, BadgeTone>> = {
  absent: 'neutral',
  not_planned: 'neutral',
  draft: 'warning',
  scheduled: 'info',
  published: 'success',
};
/** The action each target state needs beyond writing (R-32-63); a missing right disables the button with a reason. */
const NEEDS: Readonly<
  Partial<Record<LanguageStatus, 'content.publish' | 'content.language.manage'>>
> = {
  published: 'content.publish',
  scheduled: 'content.publish',
  not_planned: 'content.language.manage',
  absent: 'content.language.manage',
};
const CONFIRMED: ReadonlySet<LanguageStatus> = new Set(['not_planned', 'absent']);

/**
 * The status strip of a page (R-32-37): one row per site language with its state as text, an "unpublished changes"
 * note, the scheduled time and the actions its state allows. Every row is a list item with real buttons, so the strip
 * is reachable by keyboard; nothing relies on color. Unpublishing, marking a language not planned and scheduling ask
 * first. The strip works on the saved page: it is disabled while the editor holds unsaved changes.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, PublishDialog, Badge, Button, Dialog, FormFieldWrapper, Input, TranslocoPipe],
  selector: 'bx-language-strip',
  styleUrl: './language-strip.scss',
  templateUrl: './language-strip.html',
})
export class LanguageStrip {
  public readonly listingId = input<string>();
  public readonly blogPost = input(false);
  public readonly publicPath = output<string | undefined>();
  public readonly contentId = input.required<string>();
  public readonly entity = input<'content' | 'page'>('content');
  public readonly pageTitle = input('');
  public readonly pageVersion = input<number | null>(null);
  public readonly pageContents = input<
    readonly { readonly contentId: string; readonly version: number }[]
  >([]);
  public readonly stale = output<void>();
  public readonly published = output<readonly AdminLanguageState['locale'][]>();
  public readonly withdrawn = output<readonly AdminLanguageState['locale'][]>();
  protected readonly pageCheck = signal<PublicationCheck | null>(null);
  protected readonly pageBatch = signal<readonly (Pending & { readonly publishAt?: string })[]>([]);
  protected readonly pageLocales = computed(() => this.pageBatch().map(row => row.locale));
  private pagePublished: AdminLanguageState['locale'][] = [];
  private pageIsBatch = false;
  private readonly pageReleased = new Set<string>();
  /** A new value (the saved version of the page) reads the states again. */
  public readonly stateKey = input<unknown>(null);
  public readonly disabled = input(false);
  public readonly readonly = input(false);
  public readonly initialStates = input<readonly AdminLanguageState[]>([]);
  /** A sentence for the publish and schedule confirmation, such as the blocks that start later. */
  public readonly notice = input<{
    readonly key: string;
    readonly params: Record<string, unknown>;
  } | null>(null);
  public readonly changed = output<void>();
  /** Whether the page has stored language states (version above 0): publication then goes only through this strip. */
  public readonly managed = output<boolean>();
  public readonly states = output<readonly AdminLanguageState[]>();
  public readonly referenceSelected = output<PublicationReference>();
  protected readonly publishDialog = viewChild.required(PublishDialog);
  protected readonly mediaPending = signal<(Pending & { readonly publishAt?: string }) | null>(
    null,
  );
  protected scheduledFailure(code: string): string {
    return this.transloco.translate('admin.publishDialog.scheduledFailure', {
      reason: this.transloco
        .translate<string>(publicationFailureReason(code))
        .replace(/[.!?]$/, ''),
    });
  }
  protected readonly publishWithImages = async (
    releaseMedia: readonly ReleaseMedia[],
  ): Promise<void> => {
    if (this.entity() === 'page') {
      try {
        await this.publishPageInventory(releaseMedia);
        this.mediaSucceeded = true;
      } catch (error) {
        this.mediaFailure = this.failure(error);
        throw error;
      }
      return;
    }
    const pending = this.mediaPending();
    const row = this.rows().find(item => item.locale === pending?.locale);
    if (this.readonly() || pending === null || row === undefined) return;
    let result;
    try {
      result = await firstValueFrom(
        adminMutation(
          this.source().change(this.contentId(), pending.locale, {
            to: pending.to,
            ...(this.listingId() ? { listingId: this.listingId() } : {}),
            version: row.version,
            releaseMedia,
            ...(pending.publishAt === undefined ? {} : { publishAt: pending.publishAt }),
          }),
          'outcome',
        ),
      );
    } catch (failure) {
      this.mediaFailure = this.failure(failure);
      throw failure;
    }
    this.rows.set(result.languages);
    if (this.blogPost())
      this.publicPath.emit(
        result.languages.find(language => language.locale === pending.locale)?.publicPath,
      );
    this.mediaSucceeded = true;
    this.changed.emit();
  };
  protected conflict(): void {
    this.error.set('admin.languageStrip.error.conflict');
    this.mediaFailure = 'admin.languageStrip.error.conflict';
    this.conflictReload = this.reloadStates();
    if (this.entity() === 'page') this.stale.emit();
  }

  protected readonly session = inject(AdminSession);
  private source(): ContentLanguagesApi | PagePublicationApi {
    return this.entity() === 'page'
      ? this.injector.get(PagePublicationApi)
      : this.injector.get(ContentLanguagesApi);
  }
  private writePermission(): 'page.write' | 'blog.write' {
    return this.entity() === 'page' ? 'page.write' : 'blog.write';
  }
  private permission(value: 'content.publish' | 'content.language.manage'): string {
    return this.entity() === 'page' ? value.replace('content.', 'page.') : value;
  }
  private readonly destroy = inject(DestroyRef);
  private batchConfirmation: ((confirmed: boolean) => void) | null = null;
  private mediaCompletion: ((published: boolean) => void) | null = null;
  private mediaSucceeded = false;
  private mediaFailure: string | null = null;
  private retrySchedule: {
    readonly locale: AdminLanguageState['locale'];
    readonly value: string;
  } | null = null;
  private conflictReload: Promise<void> | null = null;
  protected readonly batchLanguages = signal<readonly AdminLanguageState['locale'][] | null>(null);

  constructor() {
    this.destroy.onDestroy(() => {
      this.batchConfirmation?.(false);
      this.mediaCompletion?.(false);
    });
  }

  /**
   * The toolbar and strip share transitions, confirmations and protected-image decisions. A failure is said where the
   * person clicked: here for one language, in the editor for this batch, so the strip keeps no message of it.
   */
  public async publishPending(
    states: readonly AdminLanguageState[],
    opener: HTMLElement | null,
  ): Promise<LanguagePublishResult> {
    if (this.readonly()) return { published: [], failed: [], states: this.rows() };
    this.rows.set(states);
    this.publicationOpener = opener;
    this.error.set(null);
    if (this.entity() === 'page') {
      const pending = states.filter(row => row.state === 'published');
      if (!this.session.can('page.write') || !this.session.can('page.publish'))
        return this.batchResult(
          [],
          pending.map(row => ({
            locale: row.locale,
            reason: 'admin.languageStrip.error.forbidden',
          })),
        );
      await this.preparePagePublication(
        pending.map(row => ({ locale: row.locale, to: 'published' })),
        true,
      );
      const reason = this.error();
      return this.batchResult(
        this.pagePublished,
        reason === null
          ? []
          : pending
              .filter(row => !this.pagePublished.includes(row.locale))
              .map(row => ({ locale: row.locale, reason })),
      );
    }
    const pending = states.filter(row => row.state === 'published' && row.unpublishedChanges);
    const published: AdminLanguageState['locale'][] = [];
    const failed: { locale: AdminLanguageState['locale']; reason: string }[] = [];
    if (pending.length > 0 && this.notice() !== null) {
      this.batchLanguages.set(pending.map(row => row.locale));
      const confirmed = await new Promise<boolean>(resolve => {
        this.batchConfirmation = resolve;
      });
      if (!confirmed) return { published, failed, states: this.rows() };
    }
    for (const row of pending) {
      if (this.destroy.destroyed) break;
      if (
        !this.session.can(this.writePermission()) ||
        !this.session.can(this.permission('content.publish'))
      ) {
        failed.push({ locale: row.locale, reason: 'admin.languageStrip.error.forbidden' });
        continue;
      }
      if (await this.send(row.locale, 'published', undefined, true)) published.push(row.locale);
      else {
        const reason = this.error();
        if (reason !== null) failed.push({ locale: row.locale, reason });
      }
    }
    if (!this.destroy.destroyed) this.states.emit(this.rows());
    return this.batchResult(published, failed);
  }
  private batchResult(
    published: LanguagePublishResult['published'],
    failed: LanguagePublishResult['failed'],
  ): LanguagePublishResult {
    this.error.set(null);
    return {
      published,
      failed: failed.map(({ locale, reason }) => ({
        locale,
        reason: reason === 'admin.languageStrip.error.failed' ? '' : this.sentence(reason),
      })),
      states: this.rows(),
    };
  }

  protected scheduleInvalid(): void {
    const pending = this.mediaPending();
    if (this.entity() === 'page' && pending?.to === 'scheduled') {
      this.retrySchedule = { locale: pending.locale, value: this.when() };
    }
  }

  protected async mediaClosed(): Promise<void> {
    await this.conflictReload;
    this.conflictReload = null;
    const complete = this.mediaCompletion;
    this.mediaCompletion = null;
    if (!this.mediaSucceeded && this.mediaFailure !== null) this.error.set(this.mediaFailure);
    complete?.(this.mediaSucceeded);
    this.mediaPending.set(null);
    if (this.entity() === 'page') {
      this.pageBatch.set([]);
      this.pageCheck.set(null);
    }
    const retry = this.retrySchedule;
    this.retrySchedule = null;
    if (retry !== null) {
      this.error.set(null);
      this.mediaFailure = null;
      this.when.set(retry.value);
      this.pending.set({ locale: retry.locale, to: 'scheduled' });
      this.timeError.set('admin.languageStrip.error.pastTime');
      afterNextRender(() => this.timeInput()?.focus(), { injector: this.injector });
    }
  }
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);
  private publicationOpener: HTMLElement | null = null;
  private readonly language = inject(AdminLanguage);
  private readonly refusal = inject(RefusalNotice);
  protected readonly displayLocale = computed(() => this.language.locale());
  private readonly transloco = inject(TranslocoService);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly timeError = signal<string | null>(null);
  private readonly timeInput = viewChild(Input);
  private readonly waitSeconds = signal(60);
  /** The text of an error; a rate limit names its cause and the time to wait. */
  protected sentence(key: string): string {
    const wait = formatDuration(this.waitSeconds(), this.displayLocale(), 'wait');
    const text = this.transloco.translate<string>(key, { wait });

    return key === 'rateLimit.text'
      ? `${this.transloco.translate<string>('rateLimit.title')}. ${text}`
      : text;
  }
  protected readonly pending = signal<Pending | null>(null);
  protected readonly when = signal('');
  protected readonly loaded = rxResource({
    // Content already delivers a complete snapshot. Do not race a redundant list read against a toolbar publish.
    params: () =>
      this.initialStates().length > 0 ? undefined : { id: this.contentId(), key: this.stateKey() },
    stream: ({ params }) => this.source().list(params.id),
  });
  /** The states of the last read; the answer of a change replaces them until the next read. */
  protected readonly rows = linkedSignal<readonly AdminLanguageState[]>(
    () => this.loaded.value()?.languages ?? this.initialStates(),
  );
  private readonly reportManaged = effect(() => {
    const rows = this.rows();
    if (rows.length > 0) this.states.emit(rows);
    if (rows.length > 0) this.managed.emit(rows.some(item => item.version > 0));
  });
  protected readonly canPublish = computed(() =>
    this.session.can(this.permission('content.publish')),
  );
  protected readonly canManage = computed(() =>
    this.session.can(this.permission('content.language.manage')),
  );
  protected readonly dialogOpen = computed(
    () => this.pending() !== null || this.batchLanguages() !== null,
  );
  protected readonly pendingName = computed(() => {
    const batch = this.batchLanguages();
    if (batch !== null) return batch.map(locale => LANGUAGE_NAMES[locale]).join(', ');
    const pending = this.pending();
    return pending === null ? '' : LANGUAGE_NAMES[pending.locale];
  });
  protected readonly pendingText = computed(() => {
    const pending = this.pending();
    return this.batchLanguages() !== null
      ? 'admin.languageStrip.confirm.published'
      : pending === null
        ? ''
        : pending.to === 'draft' &&
            this.rows().find(row => row.locale === pending.locale)?.state === 'scheduled'
          ? 'admin.languageStrip.confirm.cancelSchedule'
          : `admin.languageStrip.confirm.${pending.to}`;
  });

  protected name(row: AdminLanguageState): string {
    return LANGUAGE_NAMES[row.locale];
  }
  protected tone(row: AdminLanguageState): BadgeTone {
    return TONES[row.state];
  }
  protected time(timestamp: string | null): string {
    return publicationDateLabel(timestamp, this.language.locale());
  }
  /** The translation key of the button that takes a language from its state to `to`. */
  protected label(row: AdminLanguageState, to: LanguageStatus): string {
    if (to === 'draft') {
      return `admin.languageStrip.action.draftFrom.${row.state}`;
    }
    return to === 'published' && row.state === 'published'
      ? 'admin.languageStrip.action.publishChanges'
      : `admin.languageStrip.action.${to}`;
  }
  /** The reason as a sentence for the tooltip of a disabled button; null when the button works. */
  protected why(row: AdminLanguageState, to: LanguageStatus): string | null {
    const key = this.reason(row, to);
    return key === null
      ? null
      : this.transloco.translate(key, { language: LANGUAGE_NAMES[row.locale] });
  }
  /** The distinct reasons why an action is disabled, as visible text (a title is out of reach of the keyboard). */
  protected reasons(row: AdminLanguageState): readonly string[] {
    const keys = row.transitions.map(to => this.reason(row, to)).filter(key => key !== null);
    return [...new Set(keys)].map(key =>
      this.transloco.translate(key, { language: LANGUAGE_NAMES[row.locale] }),
    );
  }
  /** Why the button is disabled, or null when it is not. */
  protected reason(row: AdminLanguageState, to: LanguageStatus): string | null {
    if (this.readonly()) return 'admin.blog.trash.readOnly';
    if (this.disabled()) return 'admin.languageStrip.reason.unsaved';
    if (!this.session.can(this.writePermission()))
      return this.entity() === 'page'
        ? 'admin.page.editor.publish.noWrite'
        : 'admin.languageStrip.reason.write';
    const needs =
      NEEDS[to] ??
      (row.state === 'published' || row.state === 'scheduled' ? 'content.publish' : undefined);
    if (needs !== undefined && !this.session.can(this.permission(needs))) {
      return needs === 'content.publish'
        ? 'admin.languageStrip.reason.publish'
        : 'admin.languageStrip.reason.manage';
    }
    if (this.entity() === 'page' && (to === 'published' || to === 'scheduled')) {
      if (row.blocked?.some(reason => reason.code === 'needs_content'))
        return 'admin.page.editor.publish.needsContent';
    }
    if (to === 'draft' && !row.hasTranslation) return 'admin.languageStrip.reason.noText';
    if ((to === 'published' || to === 'scheduled') && !row.hasTranslation) {
      return 'admin.languageStrip.reason.noText';
    }
    return null;
  }
  protected choose(row: AdminLanguageState, to: LanguageStatus): void {
    if (this.busy() || this.publishDialog().loading() || this.reason(row, to) !== null) return;
    if (this.entity() === 'page' && this.pageBatch().length > 0) return;
    const opener = this.document.activeElement;
    this.publicationOpener = opener instanceof HTMLElement ? opener : null;
    this.error.set(null);
    const leavesPublication =
      to === 'draft' && (row.state === 'published' || row.state === 'scheduled');
    // publishing asks first when the page holds blocks that start later: the notice sits in the confirmation
    const announces = to === 'published' && this.notice() !== null;
    if (to === 'scheduled' || CONFIRMED.has(to) || leavesPublication || announces) {
      this.when.set('');
      this.timeError.set(null);
      this.pending.set({ locale: row.locale, to });
      return;
    }
    void this.send(row.locale, to, undefined);
  }
  protected async confirm(): Promise<void> {
    if (this.batchConfirmation !== null) {
      const resolve = this.batchConfirmation;
      this.batchConfirmation = null;
      this.batchLanguages.set(null);
      resolve(true);
      return;
    }
    const pending = this.pending();
    if (pending === null) return;
    let publishAt: string | undefined;
    if (pending.to === 'scheduled') {
      const at = publicationTimestamp(this.when(), null);
      if (typeof at !== 'string' || Date.parse(at) <= Date.now()) {
        this.timeError.set(
          typeof at !== 'string'
            ? 'admin.languageStrip.error.time'
            : 'admin.languageStrip.error.pastTime',
        );
        this.timeInput()?.focus();
        return;
      }
      this.timeError.set(null);
      publishAt = at;
    }
    this.pending.set(null);
    if (this.entity() === 'page' && (pending.to === 'published' || pending.to === 'scheduled')) {
      await this.preparePagePublication([{ ...pending, ...(publishAt ? { publishAt } : {}) }]);
      return;
    }
    await this.send(pending.locale, pending.to, publishAt);
  }
  protected cancel(): void {
    this.batchLanguages.set(null);
    this.batchConfirmation?.(false);
    this.batchConfirmation = null;
    this.pending.set(null);
  }

  private async send(
    locale: AdminLanguageState['locale'],
    to: LanguageStatus,
    publishAt: string | undefined,
    batch = false,
  ): Promise<boolean> {
    const row = this.rows().find(item => item.locale === locale);
    if (this.readonly() || row === undefined) return false;
    if (this.entity() === 'page' && (to === 'published' || to === 'scheduled'))
      return this.preparePagePublication([{ locale, to, ...(publishAt ? { publishAt } : {}) }]);
    this.error.set(null);
    this.busy.set(true);
    try {
      const result = await firstValueFrom(
        adminMutation(
          this.source().change(this.contentId(), locale, {
            to,
            ...((to === 'published' || to === 'scheduled') && this.listingId()
              ? { listingId: this.listingId() }
              : {}),
            ...(publishAt === undefined ? {} : { publishAt }),
            version: row.version,
          }),
          'outcome',
        ),
      );
      this.rows.set(result.languages);
      if (this.blogPost())
        this.publicPath.emit(
          result.languages.find(language => language.locale === locale)?.publicPath,
        );
      this.changed.emit();
      if (this.entity() === 'page' && row.state === 'published' && to === 'draft')
        this.withdrawn.emit([locale]);
      return true;
    } catch (failure) {
      const problem = toApiError(failure);
      if (
        problem.status === 422 &&
        problem.references !== undefined &&
        (to === 'published' || to === 'scheduled')
      ) {
        this.mediaPending.set({ locale, to, ...(publishAt === undefined ? {} : { publishAt }) });
        this.mediaSucceeded = false;
        this.mediaFailure = null;
        const completion = batch
          ? new Promise<boolean>(resolve => {
              this.mediaCompletion = resolve;
            })
          : null;
        afterNextRender(
          () => {
            void this.publishDialog().show(undefined, this.publicationOpener);
          },
          { injector: this.injector },
        );
        return completion === null ? false : await completion;
      }
      this.error.set(this.failure(failure));
      if (batch || this.initialStates().length > 0) await this.reloadStates();
      else this.loaded.reload();
      return false;
    } finally {
      this.busy.set(false);
    }
  }
  private async reloadStates(): Promise<void> {
    try {
      this.rows.set((await firstValueFrom(this.source().list(this.contentId()))).languages);
    } catch {
      // Keep the last saved states and the existing error when the reload also fails.
    }
  }

  private matchesPage(check: PublicationCheck): boolean {
    const actual = check.contentVersions;
    const expected = this.pageContents();
    return (
      check.pageVersion === this.pageVersion() &&
      actual?.length === expected.length &&
      expected.every(row =>
        actual?.some(item => item.contentId === row.contentId && item.version === row.version),
      )
    );
  }

  private async preparePagePublication(
    pending: readonly (Pending & { readonly publishAt?: string })[],
    batch = false,
  ): Promise<boolean> {
    if (pending.length === 0 || this.readonly() || (!batch && this.disabled())) return false;
    this.busy.set(true);
    this.pagePublished = [];
    this.pageIsBatch = batch;
    this.pageReleased.clear();
    this.mediaSucceeded = false;
    this.mediaFailure = null;
    let dialogPending = false;
    try {
      const check = await firstValueFrom(
        this.injector
          .get(PagePublicationApi)
          .publicationCheck(this.contentId(), batch ? undefined : pending[0]?.locale),
      );
      if (!this.matchesPage(check)) {
        this.conflict();
        return false;
      }
      this.pageCheck.set(check);
      this.pageBatch.set(pending);
      this.mediaPending.set(pending[0] ?? null);
      const needsDialog =
        !batch ||
        check.references.length > 0 ||
        (check.sharedContents?.length ?? 0) > 0 ||
        (check.blocked?.length ?? 0) > 0 ||
        this.notice() !== null;
      if (!needsDialog) {
        await this.publishPageInventory([]);
        this.mediaSucceeded = true;
        return true;
      }
      const complete = batch
        ? new Promise<boolean>(resolve => {
            this.mediaCompletion = resolve;
          })
        : null;
      dialogPending = true;
      afterNextRender(
        () => {
          void this.publishDialog().show(check, this.publicationOpener);
        },
        { injector: this.injector },
      );
      return complete === null ? false : await complete;
    } catch (error) {
      this.error.set(this.failure(error));
      if (toApiError(error).status === 409) this.conflict();
      return false;
    } finally {
      this.busy.set(false);
      if (!dialogPending) {
        this.pageBatch.set([]);
        this.pageCheck.set(null);
        this.mediaPending.set(null);
      }
    }
  }

  private async publishPageInventory(items: readonly ReleaseMedia[]): Promise<void> {
    const check = this.pageCheck();
    if (check === null || !this.matchesPage(check)) {
      this.conflict();
      throw new ApiError(409);
    }
    try {
      for (const pending of this.pageBatch()) {
        if (this.pagePublished.includes(pending.locale)) continue;
        const row = this.rows().find(row => row.locale === pending.locale);
        const revision = check.checkRevisions?.[pending.locale];
        if (!row || !revision || !/^[a-f0-9]{64}$/.test(revision)) throw new ApiError(409);
        const releaseMedia = items.filter(
          item =>
            !this.pageReleased.has(item.id) &&
            check.references.some(
              reference =>
                reference.id === item.id &&
                reference.usedIn.some(
                  use => use.locale === undefined || use.locale === pending.locale,
                ),
            ),
        );
        const change: PageLanguageStateChange = {
          to: pending.to,
          version: row.version,
          checkRevision: revision,
          ...(pending.publishAt ? { publishAt: pending.publishAt } : {}),
          ...(releaseMedia.length ? { releaseMedia } : {}),
        };
        const result = await firstValueFrom(
          adminMutation(
            this.injector.get(PagePublicationApi).change(this.contentId(), pending.locale, change),
            'outcome',
          ),
        );
        this.rows.set(result.languages);
        this.pagePublished.push(pending.locale);
        for (const item of releaseMedia) this.pageReleased.add(item.id);
      }
    } finally {
      if (this.pagePublished.length > 0) this.changed.emit();
      if (!this.pageIsBatch) {
        const published = this.pageBatch().filter(
          row => row.to === 'published' && this.pagePublished.includes(row.locale),
        );
        if (published.length > 0) this.published.emit(published.map(row => row.locale));
      }
    }
  }
  private failure(failure: unknown): string {
    const problem = toApiError(failure);
    if (problem.status === 429) {
      this.waitSeconds.set(problem.retryAfter ?? 60);
      return 'rateLimit.text';
    }
    if (problem.status === 403) return 'admin.languageStrip.error.forbidden';
    if (problem.status === 409) return 'admin.languageStrip.error.conflict';
    const message =
      this.refusal.take(failure) ??
      // The notice of the administration speaks for changes only, and the check before a publication reads.
      (problem.code === 'storage_busy' ? 'media.error.storageBusy' : placementError(problem));
    if (message) return message;
    if (problem.status === 422) return 'admin.languageStrip.error.rejected';
    return 'admin.languageStrip.error.failed';
  }
}
