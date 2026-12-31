import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import {
  FormField,
  form,
  maxLength,
  readonly,
  required,
  submit,
  type ValidationError,
} from '@angular/forms/signals';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  ApiError,
  isLegalKind,
  LegalAdminApi,
  type LegalDocument,
  type LegalKind,
  type LegalPlaceholder,
  type LegalPreview,
  type LegalRevision,
  type LegalText,
  type StaffAccount,
  toApiError,
  UsersAdminApi,
} from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Button,
  Dialog,
  ErrorState,
  FormatDate,
  FormFieldWrapper,
  Input,
  RichText,
  Skeleton,
  ToastClearance,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type LeaveConfirmation } from '@basic/features/admin-layout';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import { isLocale, LANGUAGE_NAMES, type Locale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import {
  catchError,
  firstValueFrom,
  forkJoin,
  map,
  type Observable,
  of,
  switchMap,
  tap,
  throwError,
} from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';

import { authorOf, LEGAL_ACTIONS, legalProblem, templateText } from './legal-data';
import { MarkdownEditor } from './markdown-editor';

/** `LegalRevision::MAX_TITLE` of the backend. */
const TITLE_MAX = 200;

type ServerErrors = ValidationError.WithOptionalFieldTree[] | undefined;

interface Loaded {
  readonly document: LegalDocument;
  readonly text: LegalRevision | null;
  readonly placeholders: readonly LegalPlaceholder[];
  readonly users: readonly StaffAccount[] | null;
}

const EMPTY: LegalText = { title: '', body: '' };

/**
 * The editor of one legal document in one language (SR-07): title and Markdown text, the approved placeholders as a
 * plain list, the preview of the saved draft as the API renders it (`no-store`, never rendered here from the source),
 * publish after a confirmation, and the last change. It opens the latest draft, else the live revision, else the
 * template supplied by the backend (empty when missing in this language). Every write carries the version the
 * editor saw: a 409 keeps the text in the field and offers to reload the current one, nothing is overwritten. A first
 * draft is created only while the document is as it was when it opened, so two editors do not start parallel drafts
 * unnoticed, and it carries the live revision the editor saw, so a publication in between is a 409 as well. Saving
 * appears with `legal.write`, publishing with `legal.publish`; the server checks both.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'unload($event)' },
  imports: [
    AdminPageActions,
    AdminSaveRecovery,
    Alert,
    Button,
    Dialog,
    ErrorState,
    FormField,
    FormFieldWrapper,
    FormatDate,
    Input,
    RichText,
    RouterLink,
    Skeleton,
    MarkdownEditor,
    ToastClearance,
    TranslocoPipe,
  ],
  selector: 'bx-admin-legal-editor',
  styleUrl: './admin-legal-editor.scss',
  templateUrl: './admin-legal-editor.html',
})
export class AdminLegalEditor implements LeaveConfirmation {
  protected readonly saveFailure = new AdminSaveFailure();
  private readonly api = inject(LegalAdminApi);
  private readonly users = inject(UsersAdminApi);
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly params = toSignal(
    inject(ActivatedRoute).paramMap.pipe(
      map(params => ({ kind: params.get('kind') ?? '', locale: params.get('locale') ?? '' })),
    ),
    { requireSync: true },
  );
  /** The document as it was when the editor opened: a first draft is created only while it is still so. */
  private known: LegalDocument | null = null;
  private decide: ((leave: boolean) => void) | null = null;

  protected readonly session = inject(AdminSession);
  protected readonly canWrite = computed(() => this.session.can(LEGAL_ACTIONS.write));
  protected readonly canPublish = computed(() => this.session.can(LEGAL_ACTIONS.publish));
  protected readonly model = signal<LegalText>(EMPTY);
  protected readonly editor = form(this.model, path => {
    required(path.title);
    maxLength(path.title, TITLE_MAX);
    required(path.body);
    readonly(path.title, () => !this.canWrite());
    readonly(path.body, () => !this.canWrite());
  });
  /** The text as the server holds it: the editor differs from it while there are unsaved changes. */
  protected readonly saved = signal<LegalText>(EMPTY);
  protected readonly draft = signal<LegalRevision | null>(null);
  protected readonly published = signal<LegalRevision | null>(null);
  protected readonly previewed = signal<LegalPreview | null>(null);
  protected readonly saving = signal(false);
  protected readonly busy = signal(false);
  protected readonly confirming = signal(false);
  protected readonly leaving = signal(false);
  protected readonly outcome = signal<'idle' | 'invalid' | 'conflict' | 'failed'>('idle');
  protected readonly templateHint = signal<'started' | 'missing' | null>(null);

  protected readonly loaded = rxResource({
    params: () => this.params(),
    stream: ({ params }) =>
      this.load(params.kind, params.locale).pipe(tap(state => this.apply(state))),
  });

  protected readonly heading = computed(() => {
    const { kind, locale } = this.params();

    this.lang();

    return isLegalKind(kind) && isLocale(locale)
      ? `${this.transloco.translate(`admin.legal.kind.${kind}`)} · ${LANGUAGE_NAMES[locale]}`
      : '';
  });
  protected readonly dirty = computed(() => {
    const text = this.model();
    const saved = this.saved();

    return text.title !== saved.title || text.body !== saved.body;
  });
  /** The newer of draft and live revision: when and by whom the document last changed. */
  protected readonly lastChange = computed(() => {
    const latest = [this.draft(), this.published()]
      .filter(revision => revision !== null)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    const users = this.loaded.hasValue() ? this.loaded.value().users : null;

    this.lang();

    if (latest === undefined) {
      return null;
    }

    const author = authorOf(latest.authorId, this.session.me()?.id, users);

    return {
      at: latest.updatedAt,
      by: this.transloco.translate(author.key, { name: author.name }),
    };
  });
  protected readonly titleError = computed(() => this.fieldError(this.editor.title, 'title'));
  protected readonly bodyError = computed(() => this.fieldError(this.editor.body, 'body'));
  protected readonly problem = computed(() => {
    this.lang();

    return legalProblem(this.loaded.error(), key => this.transloco.translate<string>(key));
  });

  public canLeave(): boolean | Promise<boolean> {
    if (!this.dirty()) {
      return true;
    }

    this.leaving.set(true);

    return new Promise(resolve => (this.decide = resolve));
  }

  protected answer(leave: boolean): void {
    this.decide?.(leave);
    this.decide = null;
    this.leaving.set(false);
  }

  protected unload(event: BeforeUnloadEvent): void {
    if (this.dirty()) {
      event.preventDefault();
    }
  }

  /** How a placeholder is written in the text. */
  protected token(key: string): string {
    return `{{ ${key} }}`;
  }

  /** Reads the document again; the text in the editor is replaced by the stored one. */
  protected reload(): void {
    this.outcome.set('idle');
    this.loaded.reload();
  }

  /**
   * An outdated draft cannot go live: the editor keeps its text and continues it as a new draft on the live revision,
   * so the next save creates that draft; nothing of the text is dropped.
   */
  protected continueAsNewDraft(): void {
    this.outcome.set('idle');
    this.draft.set(null);
    this.previewed.set(null);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();

    if (this.saving() || !this.canWrite()) {
      return;
    }

    this.saveFailure.clear();
    this.outcome.set('idle');
    this.saving.set(true);

    try {
      await submit(this.editor, {
        action: () => this.send(),
        onInvalid: () => this.outcome.set('invalid'),
      });
    } finally {
      this.saving.set(false);
    }

    if (this.editor().invalid()) {
      setTimeout(() => this.host.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    }
  }

  protected async preview(): Promise<void> {
    const draft = this.draft();

    if (draft === null || this.dirty()) {
      return;
    }

    this.busy.set(true);
    try {
      this.previewed.set(await firstValueFrom(this.api.preview(draft.id)));
    } catch {
      this.outcome.set('failed');
    } finally {
      this.busy.set(false);
    }
  }

  protected async publish(): Promise<void> {
    const draft = this.draft();

    this.confirming.set(false);
    if (draft === null || this.dirty()) {
      return;
    }

    this.outcome.set('idle');
    this.busy.set(true);
    try {
      const live = await firstValueFrom(
        adminMutation(this.api.publish(draft.id, draft.version), 'outcome'),
      );

      this.published.set(live);
      this.draft.set(null);
      this.previewed.set(null);
      this.toasts.show(this.transloco.translate('admin.legal.published'), {
        kind: 'success',
        snackbar: true,
      });
      await this.settle(live);
    } catch (error: unknown) {
      this.outcome.set(toApiError(error).status === 409 ? 'conflict' : 'failed');
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * The baseline after a publish is the revision shown, the one this publish answered with: the overview is read again
   * only for its latest draft (an older one may still be there). A newer publication by someone else is never adopted
   * silently: it is the conflict message, and the next save meets it as well.
   */
  private async settle(live: LegalRevision): Promise<void> {
    const shown: LegalDocument = {
      kind: live.kind,
      locale: live.locale,
      published: live,
      draft: null,
      changedAt: live.updatedAt,
      template: null,
    };
    const now = await this.current(live.kind, live.locale).catch(() => null);

    this.known = now === null ? shown : { ...now, published: live };
    if (now !== null && now.published?.id !== live.id) {
      this.outcome.set('conflict');
    }
  }

  private load(kind: string, locale: string): Observable<Loaded> {
    if (!isLegalKind(kind) || !isLocale(locale)) {
      return throwError(() => new ApiError(404));
    }

    return this.api.documents().pipe(
      map(documents => documents.find(item => item.kind === kind && item.locale === locale)),
      switchMap(document => {
        if (document === undefined) {
          return throwError(() => new ApiError(404));
        }

        const shown = document.draft ?? document.published;

        return forkJoin({
          document: of(document),
          text: shown === null ? of(null) : this.api.revision(shown.id),
          placeholders: this.api.placeholders(locale),
          // only with `users.read` the author ids can be named; a failure of the list leaves them unnamed
          users: this.session.can('users.read')
            ? this.users.list({ includeTrash: true }).pipe(catchError(() => of(null)))
            : of(null),
        });
      }),
    );
  }

  private apply(state: Loaded): void {
    const template = state.document.template;
    const text =
      state.text === null
        ? template === null
          ? EMPTY
          : templateText(template)
        : { title: state.text.title, body: state.text.body ?? '' };

    this.templateHint.set(state.text !== null ? null : template === null ? 'missing' : 'started');
    this.known = state.document;
    this.published.set(state.document.published);
    this.draft.set(state.document.draft === null ? null : state.text);
    this.previewed.set(null);
    this.saved.set(text);
    this.model.set(text);
    this.editor().reset();
  }

  /** A revised draft carries the version seen; a first draft is created only while the document is as it opened. */
  private async send(): Promise<ServerErrors> {
    const text = this.model();
    const draft = this.draft();
    const { kind, locale } = this.params();

    try {
      if (draft === null && (await this.changedMeanwhile(kind, locale))) {
        this.outcome.set('conflict');

        return [];
      }

      const stored = await firstValueFrom(
        draft === null
          ? adminMutation(
              this.api.createDraft(kind as LegalKind, locale as Locale, text, this.base()),
              {
                failure: this.saveFailure,
                reload: () => this.reload(),
                retry: () => this.save(new Event('submit')),
              },
            )
          : adminMutation(this.api.reviseDraft(draft.id, draft.version, text), {
              failure: this.saveFailure,
              reload: () => this.reload(),
              retry: () => this.save(new Event('submit')),
            }),
      );

      this.draft.set(stored);
      this.templateHint.set(null);
      this.known = this.known === null ? null : { ...this.known, draft: stored };
      this.saved.set(text);
      this.previewed.set(null);
      this.toasts.show(this.transloco.translate('admin.legal.saved'), {
        kind: 'success',
        snackbar: true,
      });

      return undefined;
    } catch (error: unknown) {
      if (
        this.saveFailure.capture(
          error,
          () => this.save(new Event('submit')),
          () => this.reload(),
        )
      )
        return;
      return this.refused(toApiError(error));
    }
  }

  /** The live revision the editor started from (0: none): the server refuses a first draft on any other. */
  private base(): number {
    return this.known?.published?.revision ?? 0;
  }

  private async current(kind: string, locale: string): Promise<LegalDocument | null> {
    const documents = await firstValueFrom(this.api.documents());

    return documents.find(item => item.kind === kind && item.locale === locale) ?? null;
  }

  private async changedMeanwhile(kind: string, locale: string): Promise<boolean> {
    const known = this.known;
    const now = await this.current(kind, locale);

    return (
      known === null ||
      now === null ||
      now.draft?.id !== known.draft?.id ||
      now.draft?.version !== known.draft?.version ||
      now.published?.id !== known.published?.id
    );
  }

  private refused(failure: ApiError): ServerErrors {
    if (failure.status === 409) {
      this.outcome.set('conflict');

      return [];
    }
    if (failure.status === 422 && failure.violations.length > 0) {
      this.outcome.set('invalid');

      return failure.violations.map(violation => ({
        kind: 'server',
        message: violation.code,
        fieldTree: violation.field === 'title' ? this.editor.title : this.editor.body,
      }));
    }

    this.outcome.set('failed');

    return [];
  }

  private fieldError(field: typeof this.editor.title, name: 'title' | 'body'): string | undefined {
    const state = field();
    const [error] = state.errors();

    this.lang();

    if (!state.touched() || error === undefined) {
      return undefined;
    }

    const code =
      error.kind === 'server'
        ? (error.message ?? 'invalid')
        : error.kind === 'required'
          ? 'required'
          : 'invalid';

    return this.transloco.translate(
      `admin.legal.error.${name}.${['required', 'heading'].includes(code) ? code : 'invalid'}`,
      { max: TITLE_MAX },
    );
  }
}
