import { DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { rxResource, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { disabled, FormField, form } from '@angular/forms/signals';
import {
  MediaAdminApi,
  type MediaAsset,
  type MediaUsages,
  mediaPublicNameFrom,
  mediaPublicNameValid,
  toApiError,
} from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Badge,
  Button,
  Dialog,
  FileDrop,
  FormFieldWrapper,
  Icon,
  Input,
  Select,
  Skeleton,
  ToastService,
} from '@basic/components';
import {
  DEFAULT_LOCALE,
  editorLanguage,
  formatNumber,
  formatTimestamp,
  isLocale,
  LANGUAGE_NAMES,
  type Locale,
  SUPPORTED_LOCALES,
} from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import {
  exhaustMap,
  filter,
  firstValueFrom,
  type Observable,
  type Subscription,
  tap,
  timer,
} from 'rxjs';

import { AdminHint } from '../../../../features/admin-layout/admin-hint';
import {
  AdminSaveFailure,
  adminMutation,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';

import {
  MEDIA_STATE_TONES,
  mediaAddressWithName,
  mediaAltIsFileName,
  mediaAltSuggestion,
  mediaDefaultTitle,
  mediaDocumentLink,
  mediaError,
  mediaKindText,
  mediaLabel,
  mediaPublicTitle,
  mediaSourceSet,
  mediaThumbnail,
} from './media-data';

function draft(item: MediaAsset): Record<Locale, { title: string; alt: string; caption: string }> {
  return Object.fromEntries(
    SUPPORTED_LOCALES.map(locale => [
      locale,
      {
        title: item.title[locale]?.trim()
          ? (item.title[locale] ?? '')
          : mediaDefaultTitle(item.filename),
        // The alt text as it is stored: the words of a file name are offered beside the field, never put into it.
        alt: item.alt[locale] ?? '',
        caption: item.caption?.[locale] ?? '',
      },
    ]),
  ) as Record<Locale, { title: string; alt: string; caption: string }>;
}
/**
 * An e-mail address or a telephone number that shows only by a sign the conversion drops: `@`, or `+` before at least
 * seven digits (`+49 211 7654321` would be `49-211-7654321`). "Version +1" is an ordinary title. A number without the
 * plus is refused by the server's own rule.
 */
const LOSES_ITS_SIGN = /@|\+[\s(]*\d(?:[\s()./-]*\d){6}/;

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'unload($event)' },
  imports: [
    AdminSaveRecovery,
    AdminHint,
    Alert,
    Badge,
    Button,
    Dialog,
    FileDrop,
    FormField,
    FormFieldWrapper,
    Icon,
    Input,
    Select,
    Skeleton,
    TranslocoPipe,
  ],
  selector: 'bx-media-detail',
  templateUrl: './media-detail.html',
  styleUrls: ['./media-detail.scss', './media-usages.scss'],
})
export class MediaDetail {
  protected readonly saveFailure = new AdminSaveFailure();
  public readonly asset = input.required<MediaAsset>();
  public readonly embedded = input(false);
  public readonly lifecycle = input(true);
  public readonly trashContext = input(false);
  public readonly defaultLocale = input<Locale>(DEFAULT_LOCALE);
  public readonly locale = input<Locale>(DEFAULT_LOCALE);
  public readonly permissions = input.required<readonly string[]>();
  public readonly closed = output<void>();
  public readonly changed = output<void>();
  public readonly updated = output<MediaAsset>();
  public readonly deleted = output<string>();
  public readonly move = output<MediaAsset>();
  private readonly destroy = inject(DestroyRef);
  private readonly api = inject(MediaAdminApi);
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly text = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private decide: ((leave: boolean) => void) | null = null;
  protected readonly base = signal<MediaAsset | null>(null);
  private readonly initialValues = signal(draft({ title: {}, alt: {} } as MediaAsset));
  protected readonly values = signal(this.initialValues());
  protected readonly fields = form(this.values, path => {
    disabled(path, () => !this.can('media.update') || this.busy());
  });
  /** The name in the public address: one per file, not one per language, so it lives beside the language fields. */
  private readonly initialName = signal('');
  private readonly nameValue = signal({ publicName: '' });
  protected readonly nameFields = form(this.nameValue, path => {
    disabled(path, () => !this.can('media.update') || this.busy());
  });
  private readonly typedName = computed(() => this.nameValue().publicName.trim());
  /**
   * A text the field or the server refused, with the reason. The message shows after the field is left or at a save,
   * never while typing, and goes away as soon as the text changes.
   */
  private readonly refusedName = signal<{
    readonly text: string;
    readonly reason: 'invalid' | 'contact';
  } | null>(null);
  protected readonly nameProblem = computed(() => {
    const refused = this.refusedName();
    return refused !== null && refused.text === this.typedName() ? refused.reason : '';
  });
  /**
   * The words offered as the alt text of the shown language while its field is empty: the title, else the words of
   * the file name. No upload and no release writes them any more (issue 2598).
   */
  protected readonly altSuggestion = computed(() =>
    this.current().kind === 'image' &&
    this.can('media.update') &&
    this.values()[this.language()].alt.trim() === ''
      ? mediaAltSuggestion(this.current(), this.language())
      : '',
  );
  /** An alt text of the time when the upload wrote the file name into it: it stays, and the form says what it is. */
  protected readonly altIsFileName = computed(
    () =>
      this.current().kind === 'image' &&
      this.can('media.update') &&
      mediaAltIsFileName(this.values()[this.language()].alt, this.current().filename),
  );
  /** An image without an alt text in any language is not released, on any way; the form says so beside the button. */
  protected readonly needsAlt = computed(
    () =>
      this.current().kind === 'image' &&
      this.current().releaseState !== 'public' &&
      !Object.values(this.current().alt).some(text => (text ?? '').trim() !== ''),
  );
  /** What the server's rule would call the file; a response without it keeps the one the list brought. */
  protected readonly suggestedName = computed(
    () => this.current().publicNameSuggestion ?? this.asset().publicNameSuggestion ?? '',
  );
  /**
   * Where the name stands. `named`: the file has one. `proposed`: it is not public and has none, so the field shows
   * the proposal, which the next release sends and sets. `plain`: it is public without a name, as every file from
   * before names existed; the field is empty, because a proposal there would look like the address in force.
   */
  protected readonly nameState = computed(() =>
    this.current().publicName ? 'named' : this.current().publicUrl ? 'plain' : 'proposed',
  );
  /**
   * The field still shows the proposal, or a text that becomes it: nothing is saved, the release sets it. Asked of the
   * name the text stands for, so the line does not appear only when the field is left.
   */
  protected readonly showsProposal = computed(
    () =>
      this.nameState() === 'proposed' &&
      this.typedName() !== '' &&
      this.settledName() === this.initialName(),
  );
  /** Public without a name and nothing typed: the note says so and offers the proposal. */
  protected readonly offersProposal = computed(
    () => this.nameState() === 'plain' && this.typedName() === '',
  );
  /** The title a release of a document makes public with it (issue 2598). Shown beside the release button. */
  protected readonly publicTitle = computed(() => mediaPublicTitle(this.current()));
  /** The name a release would publish now: the saved one, else the proposal. Shown beside the release button. */
  protected readonly releaseName = computed(
    () => this.current().publicName ?? this.suggestedName(),
  );
  /**
   * The name the text of the field stands for: itself when it is a name or empty, else what leaving the field makes of
   * it ("Unser Team 2026" is "unser-team-2026"). Null for a text that cannot become a name, and for one with an e-mail
   * address or an international telephone number: converted, it would no longer look like one, and the server could not
   * refuse it.
   */
  private readonly settledName = computed(() => {
    const typed = this.typedName();
    if (typed === '' || mediaPublicNameValid(typed)) return typed;
    return LOSES_ITS_SIGN.test(typed)
      ? null
      : mediaPublicNameFrom(typed, this.defaultLocale() === 'de', this.current().kind);
  });
  /**
   * The public address with the name of the field, so a rename is seen before it is saved. It follows the text while
   * it is typed, with the name the text will become: leaving the field then changes no line of the form, and the
   * button under the mouse stays where it is. While the text cannot become a name, the address in force stays; an
   * empty field shows the plain address.
   */
  protected readonly addressPreview = computed(() => {
    const url = this.current().publicUrl;
    if (!url) return null;
    const name = this.settledName();
    return name === null ? url : mediaAddressWithName(url, name);
  });
  protected readonly renaming = computed(
    () => this.addressPreview() !== null && this.addressPreview() !== this.current().publicUrl,
  );
  protected readonly language = signal<Locale>(
    SUPPORTED_LOCALES[editorLanguage()] ?? DEFAULT_LOCALE,
  );
  protected readonly languages = SUPPORTED_LOCALES.map(value => ({
    value,
    label: LANGUAGE_NAMES[value],
  }));
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly conflict = signal(false);
  protected readonly confirming = signal(false);
  protected readonly restoring = signal(false);
  protected readonly revoking = signal(false);
  protected readonly releaseConflict = signal(false);
  protected readonly current = computed(() => this.base() ?? this.asset());
  /** The file name in pieces that end at a natural break (`-`, `.`, `_`), so it never breaks inside a word. */
  protected readonly filenameParts = computed(() =>
    (this.asset().filename ?? '').split(/(?<=[-._])/),
  );
  protected readonly regeneration = signal<MediaAsset['regeneration']>(null);
  protected readonly regenerationLoadError = signal(false);
  protected readonly regenerating = computed(() =>
    ['queued', 'processing'].includes(this.regeneration()?.status ?? ''),
  );
  private regenerationPoll: Subscription | null = null;
  private readonly regenerationNow = signal(Date.now());
  protected readonly regenerationInterrupted = computed(() => {
    const deadline = this.regeneration()?.retryAt;
    return (
      this.regenerating() && deadline !== undefined && deadline * 1000 <= this.regenerationNow()
    );
  });
  protected readonly deleteVersion = signal(0);
  protected readonly leaving = signal(false);
  protected readonly usages = signal<MediaUsages | null>(null);
  protected readonly stateTones = MEDIA_STATE_TONES;
  protected readonly thumbnail = mediaThumbnail;
  protected readonly sourceSet = mediaSourceSet;
  protected readonly loadedUsages = rxResource({
    params: () => this.asset().id,
    stream: ({ params }) => this.api.usages(params, this.text.getActiveLang()),
  });
  protected readonly dirty = computed(() => {
    const base = this.base();
    return (
      base !== null &&
      (JSON.stringify(this.values()) !== JSON.stringify(this.initialValues()) ||
        this.typedName() !== this.initialName())
    );
  });
  constructor() {
    afterRenderEffect(() => {
      if (!this.error() || !this.conflict()) return;
      const notice = this.host.querySelector<HTMLElement>('.save-error');
      notice?.focus();
      notice?.scrollIntoView?.({ block: 'nearest' });
    });
    afterNextRender(() => this.host.querySelector<HTMLButtonElement>('button')?.focus());
    effect(() => {
      const item = this.asset();
      untracked(() => {
        const next = draft(item);
        this.base.set(item);
        this.resetFields(next);
        this.error.set('');
        this.conflict.set(false);
        this.releaseConflict.set(false);
        this.revoking.set(false);
        this.watchRegeneration(item);
      });
    });
  }
  private resetFields(values: ReturnType<typeof draft>, initial = values, name?: string): void {
    this.initialValues.set(initial);
    this.fields().reset(values);
    // A file that is not public and has no name shows the proposal. It is the starting text, so saving the form
    // does not store it: the release sends the proposal that stands beside its button, and that sets the name.
    const start =
      this.current().publicName ?? (this.current().publicUrl ? '' : this.suggestedName());
    this.initialName.set(start);
    this.nameFields().reset({ publicName: name ?? start });
    this.refusedName.set(null);
  }
  /**
   * Leaving the field turns what was typed into a name: "Unser Team 2026" becomes "unser-team-2026", visible before
   * saving. Only a text that cannot be converted is refused, and one with an e-mail address or an international
   * telephone number. The lines below the field showed the converted name already, so the conversion moves nothing.
   */
  protected settleName(): boolean {
    const typed = this.typedName();
    const name = this.settledName();
    if (name === typed) return this.nameProblem() === '';
    if (name === null) {
      this.refusedName.set({
        text: typed,
        reason: LOSES_ITS_SIGN.test(typed) ? 'contact' : 'invalid',
      });
      return false;
    }
    this.nameValue.set({ publicName: name });
    return true;
  }
  /** Taking the suggested alt text is the editor's act (issue 2598); it is saved with the form like a typed one. */
  protected useAltSuggestion(): void {
    const text = this.altSuggestion();
    if (text === '' || this.busy()) return;
    const language = this.language();
    this.values.update(values => ({
      ...values,
      [language]: { ...values[language], alt: Array.from(text).slice(0, 500).join('') },
    }));
  }
  /** The proposal for a file that is public without a name goes into the field only when the editor asks for it. */
  protected useProposal(): void {
    if (!this.can('media.update') || this.busy() || !this.suggestedName()) return;
    this.nameValue.set({ publicName: this.suggestedName() });
  }
  protected can(action: string): boolean {
    return (
      this.permissions().includes(action) &&
      !(
        (this.trashContext() || this.current().trashed) &&
        ['media.update', 'media.publish'].includes(action)
      )
    );
  }
  /** This view speaks of the file it shows (issue 2743). */
  protected kindText(key: string): string {
    return mediaKindText(key, this.asset().kind);
  }
  protected label(): string {
    return (
      mediaLabel(this.base() ?? this.asset(), this.locale(), this.defaultLocale()) ||
      this.text.translate('media.untitled')
    );
  }
  protected lang(value: string): void {
    if (isLocale(value)) this.language.set(value);
  }
  protected date(): string {
    const value = this.asset().uploadedAt;
    return value ? formatTimestamp(value, this.locale(), 'date') : '';
  }
  public requestClose(): void {
    void this.close();
  }
  public canLeave(): boolean | Promise<boolean> {
    if (this.busy()) return false;
    if (!this.dirty()) return true;
    if (this.decide) return false;
    this.leaving.set(true);
    return new Promise(resolve => {
      this.decide = resolve;
    });
  }
  protected answer(leave: boolean): void {
    this.decide?.(leave);
    this.decide = null;
    this.leaving.set(false);
  }
  protected unload(event: BeforeUnloadEvent): void {
    if (this.dirty() || this.busy()) event.preventDefault();
  }
  protected async close(): Promise<void> {
    if (await this.canLeave()) this.closed.emit();
  }
  protected size(): string {
    const bytes = this.current().originalBytes;
    return bytes === null || bytes === undefined ? '' : formatNumber(bytes, this.locale());
  }
  protected async reload(reapply = false, saveReapplied = true): Promise<void> {
    const previous = this.base();
    const edits = this.values();
    const typed = this.typedName();
    const renamed = typed !== this.initialName();
    await this.run(async () => {
      const fresh = await this.result(this.api.get(this.asset().id));
      const next = draft(fresh);
      if (reapply && previous) {
        const old = this.initialValues();
        for (const locale of SUPPORTED_LOCALES) {
          for (const field of ['title', 'alt', 'caption'] as const) {
            if (edits[locale][field] !== old[locale][field])
              next[locale][field] = edits[locale][field];
          }
        }
      }
      this.base.set(fresh);
      this.resetFields(next, draft(fresh), reapply && previous && renamed ? typed : undefined);
      this.conflict.set(false);
      this.releaseConflict.set(false);
      this.watchRegeneration(fresh);
      this.updated.emit(fresh);
    });
    if (reapply && saveReapplied && !this.error()) await this.save();
  }
  protected async save(): Promise<void> {
    const base = this.base();
    if (!base || !this.can('media.update') || this.busy()) return;
    this.saveFailure.clear();
    this.error.set('');
    // Enter in the field saves without leaving it: the text is settled here as well, and a refused one stops the save.
    if (!this.settleName() || !this.dirty()) return;
    // The name goes only when the field was changed, and exactly as the field shows it. An emptied field goes as
    // `null`: the file then has no name, and the server derives none from the texts of this request.
    const name =
      this.typedName() === this.initialName() ? {} : { publicName: this.typedName() || null };
    const changes = Object.fromEntries(
      ['title', 'alt', 'caption'].map(field => [
        field,
        Object.fromEntries(
          SUPPORTED_LOCALES.filter(
            locale =>
              this.values()[locale][field as 'title'] !==
                this.initialValues()[locale][field as 'title'] ||
              (field === 'title' &&
                locale === this.language() &&
                !base.title[locale]?.trim() &&
                this.values()[locale].title !== ''),
          ).map(locale => [locale, this.values()[locale][field as 'title']]),
        ),
      ]),
    );
    await this.run(
      async () => {
        const saved = await this.result(
          adminMutation(this.api.update(base.id, { version: base.version, ...changes, ...name }), {
            failure: this.saveFailure,
            reload: () => this.reload(),
            retry: () => this.save(),
          }),
        );
        this.base.set(saved);
        const next = draft(saved);
        this.resetFields(next);
        this.conflict.set(false);
        this.updated.emit(saved);
        this.changed.emit();
        this.success('media.saved');
      },
      undefined,
      () => this.save(),
    );
  }
  protected async copy(): Promise<void> {
    const url = this.current().publicUrl;
    if (!url) return;
    await this.run(async () => {
      const clipboard = this.document.defaultView?.navigator.clipboard;
      if (!clipboard) throw new Error('Clipboard unavailable');
      await clipboard.writeText(new URL(url, this.document.baseURI).href);
      this.success('media.copied');
    }, 'media.copyFailed');
  }
  /**
   * The link a text or a newsletter stores for this document (issue 2598): its id, never its address, so the text
   * follows a rename and a later release. The link text is the title an editor sees here.
   */
  protected async copyTextLink(): Promise<void> {
    const item = this.current();
    const link = mediaDocumentLink(item.id, mediaLabel(item, this.locale(), this.defaultLocale()));
    if (item.kind !== 'document' || link === null) return;
    await this.run(async () => {
      const clipboard = this.document.defaultView?.navigator.clipboard;
      if (!clipboard) throw new Error('Clipboard unavailable');
      await clipboard.writeText(link);
      this.success('media.textLinkCopied');
    }, 'media.copyFailed');
  }
  protected readonly replacementTypes = computed(() => {
    switch (this.current().mime) {
      case 'application/pdf':
        return '.pdf';
      case 'application/gzip':
        return '.tgz,.tar.gz,.gz';
      case 'application/zip':
        return '.zip';
      default:
        return '';
    }
  });
  protected readonly canReplace = computed(
    () =>
      this.current().kind === 'document' &&
      this.current().status === 'ready' &&
      this.can('media.upload') &&
      this.can('media.update') &&
      !!this.replacementTypes(),
  );
  protected async replaceFile(files: readonly File[]): Promise<void> {
    if (
      !this.canReplace() ||
      !this.loadedUsages.hasValue() ||
      this.loadedUsages.isLoading() ||
      this.busy() ||
      this.dirty() ||
      this.conflict()
    )
      return;
    const base = this.current();
    const file = files[0];
    if (!file || files.length !== 1) {
      this.error.set('media.replaceHelp');
      return;
    }
    await this.run(async () => {
      const upload = this.api.upload(file, null, {
        operationId: this.document.defaultView?.crypto.randomUUID() ?? crypto.randomUUID(),
        duplicateAction: 'replace',
        replaceId: base.id,
        version: base.version,
      });
      const result = await this.result(
        adminMutation(upload, 'outcome').pipe(filter(event => event.type === 'asset')),
      );
      this.base.set(result.asset);
      this.updated.emit(result.asset);
      this.changed.emit();
      this.success('media.fileReplaced');
    });
  }
  protected async regenerate(): Promise<void> {
    const base = this.current();
    if (
      !this.can('media.update') ||
      this.busy() ||
      this.dirty() ||
      this.conflict() ||
      (this.regenerating() && !this.regenerationInterrupted()) ||
      base.status === 'processing'
    )
      return;
    await this.run(async () => {
      const queued = await this.result(
        adminMutation(this.api.regenerate(base.id, base.version), 'outcome'),
      );
      this.base.set(queued);
      this.watchRegeneration(queued);
      this.updated.emit(queued);
      this.changed.emit();
    });
  }
  protected refreshRegeneration(): void {
    this.watchRegeneration(this.current(), true);
  }
  protected regenerationError(): string {
    const code = this.regeneration()?.error;
    if (code === 'original_missing') return 'media.regeneration.originalMissing';
    if (code === 'original_changed' || code === 'original_invalid')
      return 'media.regeneration.originalInvalid';
    if (code === 'profile_conflict') return 'media.regeneration.profileConflict';
    if (code === 'disk_full') return 'media.regeneration.diskFull';
    if (code === 'alt_missing') return 'media.regeneration.altMissing';
    return 'media.regeneration.failedHelp';
  }
  private watchRegeneration(item: MediaAsset, force = false): void {
    this.regenerationPoll?.unsubscribe();
    this.regeneration.set(item.regeneration ?? null);
    this.regenerationLoadError.set(false);
    this.regenerationNow.set(Date.now());
    if (!force && !this.regenerating()) return;
    this.regenerationPoll = timer(force ? 0 : 1000, 1500)
      .pipe(
        tap(() => this.regenerationNow.set(Date.now())),
        exhaustMap(() => this.api.get(item.id)),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe({
        next: fresh => {
          if (
            this.busy() ||
            fresh.id !== this.current().id ||
            fresh.version < this.current().version
          )
            return;
          this.regeneration.set(fresh.regeneration ?? null);
          if (this.dirty()) {
            // Background processing must never rebase a dirty form over somebody else's metadata.
            if (fresh.version !== this.current().version) this.conflict.set(true);
          } else {
            this.base.set(fresh);
            this.resetFields(draft(fresh));
            this.updated.emit(fresh);
          }
          if (!this.regenerating()) {
            this.regenerationPoll?.unsubscribe();
            this.changed.emit();
          }
        },
        error: () => this.regenerationLoadError.set(true),
      });
  }
  protected async requestRelease(): Promise<void> {
    if (!this.can('media.publish') || this.busy() || this.conflict()) return;
    if (this.current().releaseState === 'public') {
      this.revoking.set(true);
      return;
    }
    if (this.dirty() || this.current().status !== 'ready' || this.needsAlt()) return;
    await this.changeRelease(true);
  }
  protected async changeRelease(released: boolean): Promise<void> {
    const base = this.current();
    if (
      !this.can('media.publish') ||
      this.busy() ||
      (released && (this.dirty() || base.status !== 'ready'))
    )
      return;
    await this.run(async () => {
      try {
        let saved: MediaAsset;
        if (released && base.kind === 'image') {
          const result = await this.result(
            adminMutation(
              this.api.bulkItems({
                action: 'release',
                items: [{ id: base.id, version: base.version, ...this.shownName(base) }],
              }),
              'outcome',
            ),
          );
          const entry = result.results.find(row => row.id === base.id);
          if (entry?.status === 'failed' || entry?.item === undefined || !('kind' in entry.item)) {
            this.error.set('media.bulk.code.' + (entry?.code ?? 'invalid'));
            if (entry?.code === 'version_conflict') {
              this.conflict.set(true);
              this.releaseConflict.set(true);
            }
            return;
          }
          saved = entry.item;
        } else
          saved = await this.result(adminMutation(this.releaseCall(base, released), 'outcome'));
        this.base.set(saved);
        // A revoke must preserve unsaved metadata. Only the grant and version changed.
        this.revoking.set(false);
        this.conflict.set(false);
        this.releaseConflict.set(false);
        this.updated.emit(saved);
        this.changed.emit();
        this.success(released ? 'media.previewReleased' : 'media.previewRevoked');
      } catch (error: unknown) {
        this.releaseConflict.set(toApiError(error).status === 409);
        this.revoking.set(false);
        throw error;
      }
    });
  }
  /**
   * The name a release sends: the one shown beside the button, for a file that has none. The server derives no name,
   * so a release without it would leave the file public under its plain address.
   */
  private shownName(base: MediaAsset): { readonly name?: string } {
    const name = this.releaseName();
    return base.publicName || name === '' ? {} : { name };
  }
  private releaseCall(base: MediaAsset, released: boolean): Observable<MediaAsset> {
    const name = released && base.releaseState !== 'public' ? this.shownName(base).name : undefined;
    return name === undefined
      ? this.api.release(base.id, base.version, released)
      : this.api.release(base.id, base.version, released, name);
  }
  protected async askDelete(): Promise<void> {
    if (
      !this.lifecycle() ||
      !this.can('media.delete') ||
      (this.current().trashed === true) !== this.trashContext()
    )
      return;
    this.restoring.set(false);
    await this.run(async () => {
      this.usages.set(
        await this.result(this.api.usages(this.asset().id, this.text.getActiveLang())),
      );
      this.deleteVersion.set((this.base() ?? this.asset()).version);
      this.confirming.set(true);
    });
  }
  protected askRestore(): void {
    if (
      !this.lifecycle() ||
      !this.can('media.delete') ||
      !this.current().trashed ||
      !this.trashContext() ||
      this.busy()
    )
      return;
    this.error.set('');
    this.restoring.set(true);
    this.usages.set(null);
    this.deleteVersion.set(this.current().version);
    this.confirming.set(true);
  }
  protected restoreDeleteFocus(): void {
    this.host.querySelector<HTMLButtonElement>('.delete-action button')?.focus();
  }
  protected async reloadDeletion(): Promise<void> {
    await this.run(async () => {
      const fresh = await this.result(this.api.get(this.asset().id));
      this.usages.set(await this.result(this.api.usages(fresh.id, this.text.getActiveLang())));
      this.deleteVersion.set(fresh.version);
    });
  }
  protected async remove(): Promise<void> {
    const base = this.base();
    const usage = this.usages();
    if (
      !base ||
      (!usage && !this.restoring()) ||
      !this.lifecycle() ||
      !this.can('media.delete') ||
      (base.trashed === true) !== this.trashContext()
    )
      return;
    await this.run(async () => {
      try {
        const options = {
          version: this.deleteVersion(),
          confirm: true,
          usageRevision: usage?.revision,
        };
        if (this.restoring())
          await this.result(
            adminMutation(this.api.restore(base.id, this.deleteVersion()), 'outcome'),
          );
        else if (base.trashed)
          await this.result(adminMutation(this.api.remove(base.id, options), 'outcome'));
        else await this.result(adminMutation(this.api.trash(base.id, options), 'outcome'));
        this.confirming.set(false);
        this.changed.emit();
        this.deleted.emit(base.id);
        this.closed.emit();
        this.success(
          this.restoring()
            ? 'media.trash.restored'
            : base.trashed
              ? 'media.imageDeleted'
              : 'media.trash.moved',
        );
      } catch (error: unknown) {
        const preview = toApiError(error).media;
        if (preview?.revision)
          this.usages.set({ items: preview.items ?? [], revision: preview.revision });
        throw error;
      }
    }, 'media.deleteChanged');
  }
  private success(key: string): void {
    this.toasts.show(this.text.translate(this.kindText(key)), { kind: 'success', snackbar: true });
  }
  private result<T>(source: Observable<T>): Promise<T> {
    return firstValueFrom(source.pipe(takeUntilDestroyed(this.destroy)));
  }
  private async run(
    action: () => Promise<void>,
    fallback?: string,
    retrySave?: () => Promise<void>,
  ): Promise<void> {
    this.saveFailure.clear();
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await action();
    } catch (error: unknown) {
      if (this.saveFailure.told()) return;
      if (retrySave && this.saveFailure.capture(error, retrySave, () => this.reload())) return;
      if (this.destroy.destroyed) return;
      if (!fallback) this.conflict.set(toApiError(error).status === 409);
      const refusal = toApiError(error).violations.find(
        violation => violation.field === 'publicName',
      );
      if (refusal) {
        // The field says what is wrong; the general message would only repeat it without the place.
        this.refusedName.set({
          text: this.typedName(),
          reason: refusal.code === 'contact_data' ? 'contact' : 'invalid',
        });
        return;
      }
      const message = mediaError(error, 'save');
      this.error.set(
        fallback ??
          (this.current().kind === 'document' && message === 'media.error.type'
            ? 'media.replaceHelp'
            : message),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
