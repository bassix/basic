import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  PLATFORM_ID,
  TransferState,
  afterNextRender,
  computed,
  inject,
  makeStateKey,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  type FieldTree,
  type TreeValidationResult,
  email,
  apply,
  form,
  maxLength,
  minLength,
  required,
  schema,
  submit,
} from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  type ApiError,
  isOriginRefused,
  PublicModuleState,
  SiteApi,
  FORM_CHALLENGE,
  type FormToken,
  toApiError,
} from '@basic/api';
import {
  Alert,
  Button,
  Checkbox,
  FileDrop,
  FormFieldWrapper,
  Input,
  RadioGroup,
  RateLimitNotice,
  Select,
  Textarea,
  UniqueId,
  injectLocale,
} from '@basic/components';
import { LEGAL_SLUGS, pageSegments } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { catchError, firstValueFrom, of, switchMap } from 'rxjs';

import { CONTACT_CSRF_FIELD, CONTACT_LIMITS, ContactApi, type ContactRequest } from '../../api';
import {
  type AttachmentRefusal,
  attachmentAccept,
  CONTACT_ATTACHMENTS,
  formatBytes,
  refuseAttachment,
} from '../contact-attachments';
import {
  CONTACT_FORM_FIELDS,
  type ContactFormField,
  prefillContactValues,
} from '../contact-form-fields';
import {
  CONTACT_FORM_OPTIONS,
  type ContactFormSlot,
  resolveContactFormOrder,
} from '../contact-form-options';
import { type ContactSentField, ContactSentStore } from '../contact-sent';

interface ContactModel {
  name: string;
  email: string;
  subject: string;
  message: string;
  consent: boolean;
}

type CoreField = keyof ContactModel;
type Code = keyof typeof ERROR_KEYS;
/** Rules of the newsletter import: they never come from the contact form. */
const IMPORT_CODES: ReadonlySet<string> = new Set([
  'email_column_missing',
  'too_many_rows',
  'too_large',
]);

/** One file of the attachment list: on its way to the server, kept by it (with its token), or refused. */
interface AttachedFile {
  readonly key: number;
  readonly name: string;
  readonly size: number;
  readonly state: 'uploading' | 'done' | 'error';
  /** 0 to 1 while uploading. */
  readonly share: number;
  readonly originRefused?: boolean;
  readonly token?: string;
  readonly reason?: AttachmentRefusal | 'failed' | 'limited' | 'busy';
}

/** What the form shows besides the fields; `sending` keeps the button busy and ignores a second submit. */
type Outcome =
  | { readonly kind: 'idle' | 'sending' | 'failed' | 'expired' | 'attachments' }
  | { readonly kind: 'rate-limited'; readonly retryAfter: number };

/** The minimum age of the token's `ts0` the server demands (R-95-11), measured here from the token's arrival. */
const MIN_TIME_MS = 3000;
/** A token whose `ts` is older than this is refreshed before sending (expiry is 2 hours). */
const REFRESH_AFTER_S = 3600;
const RETRY_AFTER_FALLBACK_S = 60;
/**
 * The token of the page render, handed to the browser so that it does not ask again (R-95-11). Angular's own transfer
 * cache cannot carry it: the token answer is `Cache-Control: no-store`, which that cache refuses by design.
 */
export const CONTACT_TOKEN_STATE = makeStateKey<FormToken>('contact-form-token');
/** The text of a refused file, as full literals so that the text check finds every key. */
const ATTACHMENT_ERRORS: Readonly<Record<NonNullable<AttachedFile['reason']>, string>> = {
  tooMany: 'contact.attachments.error.tooMany',
  tooLarge: 'contact.attachments.error.tooLarge',
  type: 'contact.attachments.error.type',
  empty: 'contact.attachments.error.empty',
  failed: 'contact.attachments.error.failed',
  limited: 'contact.attachments.error.limited',
  busy: 'contact.attachments.error.busy',
};
const CORE_FIELDS: readonly CoreField[] = ['name', 'email', 'subject', 'message', 'consent'];
/** The rule a validation error of Signal Forms or of the API stands for; every error is shown through this code. */
const CODES: Readonly<Record<string, Code>> = {
  required: 'required',
  minLength: 'too_short',
  too_short: 'too_short',
  maxLength: 'too_long',
  too_long: 'too_long',
};
const ERROR_KEYS = {
  required: 'contact.error.required',
  too_short: 'contact.error.tooShort',
  too_long: 'contact.error.tooLong',
  invalid: 'contact.error.invalid',
  // a password rule and a legal-text rule: the contact form has neither, so they read as any other invalid value
  compromised: 'contact.error.invalid',
  heading: 'contact.error.invalid',
} as const;

const contactSchema = schema<ContactModel>(path => {
  required(path.name);
  minLength(path.name, CONTACT_LIMITS.name.min);
  maxLength(path.name, CONTACT_LIMITS.name.max);
  required(path.email);
  email(path.email);
  maxLength(path.subject, CONTACT_LIMITS.subject.max);
  required(path.message);
  minLength(path.message, CONTACT_LIMITS.message.min);
  maxLength(path.message, CONTACT_LIMITS.message.max);
});

const isCoreField = (field: string): field is CoreField =>
  (CORE_FIELDS as readonly string[]).includes(field);

/**
 * The contact form (R-31-10): Signal Forms state and rules, the token of the page render in hidden fields, the
 * honeypot, and `POST /api/contact` after hydration. The server HTML is a plain form that posts to `/contact` for
 * visitors without JavaScript. The browser takes the token of the render from the transfer state, waits until the token
 * is 3 seconds old (measured with a monotonic clock from the moment the token reached it), refreshes a token older than
 * an hour with the old one, and after `token_expired` fetches a new token with the old `ts0` and sends exactly once
 * more. Field errors of the API are shown
 * at their fields through the same texts as the form's own rules, never the server's words; 429 shows the wait, a
 * transport failure a notice and no automatic resend. A 202 leads to the thanks page, where the focus goes to its
 * heading; the sent entries go along in memory only (`ContactSentStore`).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Alert,
    Button,
    Checkbox,
    FileDrop,
    FormFieldWrapper,
    Input,
    RadioGroup,
    RateLimitNotice,
    RouterLink,
    Select,
    Textarea,
    TranslocoPipe,
  ],
  selector: 'bx-contact-form',
  styleUrl: './contact-form.scss',
  templateUrl: './contact-form.html',
})
export class ContactForm {
  protected readonly locale = injectLocale();
  /** The privacy policy at its address in the language of the page (`/de/datenschutz`). */
  protected readonly privacy = computed(() => [
    '/',
    this.locale(),
    LEGAL_SLUGS.privacy[this.locale()],
  ]);
  protected readonly extraFields = inject(CONTACT_FORM_FIELDS);
  protected readonly options = inject(CONTACT_FORM_OPTIONS);
  protected readonly density = this.options.density ?? 'comfortable';
  protected readonly styledControls =
    this.options.surface !== undefined || this.options.density !== undefined;
  protected readonly surface = this.styledControls ? (this.options.surface ?? 'filled') : undefined;
  protected readonly csrf = CONTACT_CSRF_FIELD;
  protected readonly privacyNoticeId = inject(UniqueId).next('contact-privacy-notice');
  protected readonly requireAcknowledgement = signal(true);
  protected readonly form: FieldTree<ContactModel> = form(
    signal<ContactModel>({ name: '', email: '', subject: '', message: '', consent: false }),
    path => {
      apply(path, contactSchema);
      required(path.consent, { when: () => this.requireAcknowledgement() });
    },
  );
  /** The extra values; fields that allow it start with the valid values of the address (`?product=facades`). */
  protected readonly extra = signal<Readonly<Record<string, string>>>(
    prefillContactValues(
      inject(CONTACT_FORM_FIELDS),
      inject(ActivatedRoute).snapshot.queryParamMap,
    ),
  );
  protected readonly hp = signal('');
  /** Null in the starter: no file control. */
  protected readonly attachments = inject(CONTACT_ATTACHMENTS);
  protected readonly slots = resolveContactFormOrder(
    this.extraFields,
    this.options,
    this.attachments !== null,
  );
  private readonly fileDrop = viewChild(FileDrop);
  protected readonly files = signal<readonly AttachedFile[]>([]);
  /** False in the server render and until hydration: the control is disabled and says that files need JavaScript. */
  protected readonly hydrated = signal(false);
  protected readonly blocked = computed(
    () => this.uploading() || this.files().some(file => file.originRefused),
  );
  protected readonly uploading = computed(() =>
    this.files().some(file => file.state === 'uploading'),
  );
  protected readonly active = signal(false);
  protected readonly token = signal<FormToken | null>(null);
  protected readonly outcome = signal<Outcome>({ kind: 'idle' });
  protected readonly busy = computed(() => this.outcome().kind === 'sending');

  private readonly api = inject(ContactApi);
  private readonly site = inject(SiteApi);
  private readonly challenge = inject(FORM_CHALLENGE);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);
  private nextFile = 0;
  /** Uploads run one after the other: the server keeps each body in the small upload tmpfs until it is stored. */
  private uploads: Promise<void> = Promise.resolve();
  private readonly injector = inject(Injector);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly transfer = inject(TransferState);
  private readonly sent = inject(ContactSentStore);
  /** Rules the API reported for extra fields, by field name; cleared on the next submit. */
  private readonly extraCodes = signal<Readonly<Record<string, Code>>>({});
  /** `performance.now()` when the current `ts0` reached the browser; null until a token is here. */
  private arrivedAt: number | null = null;
  /** True once the visitor left the page: a submission in flight then neither sends nor navigates. */
  private destroyed = false;
  /** The body of the last `POST /api/contact`: what the thanks page shows after a 202. */
  private lastSent: ContactRequest | null = null;
  /** Ends a running minimum-time wait when the form is destroyed. */
  private abandonWait: (() => void) | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.abandonWait?.();
    });

    afterNextRender(() => this.hydrated.set(this.browser), { injector: this.injector });

    inject(PublicModuleState)
      .publicActive('contact')
      .pipe(
        switchMap(active => {
          this.active.set(false);
          if (!active) {
            this.transfer.remove(CONTACT_TOKEN_STATE);
            return of(null);
          }
          return this.site.get().pipe(
            catchError(() => of(null)),
            switchMap(site => {
              if (site === null) {
                this.transfer.remove(CONTACT_TOKEN_STATE);
                return of(null);
              }
              this.requireAcknowledgement.set(site.contact?.requireAcknowledgement !== false);
              this.active.set(true);
              const handedOver = this.transfer.get(CONTACT_TOKEN_STATE, null);
              this.transfer.remove(CONTACT_TOKEN_STATE);
              return handedOver === null
                ? this.api.token().pipe(catchError(() => of(null)))
                : of(handedOver);
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe(token => {
        if (!this.browser && token !== null) this.transfer.set(CONTACT_TOKEN_STATE, token);
        this.adopt(token);
      });
  }

  /** The error text of a core field once the visitor left it or tried to send. */
  protected error(field: CoreField): string | undefined {
    const state = this.form[field]();
    const first = state.errors()[0];

    return state.touched() && first ? this.text(field, CODES[first.kind] ?? 'invalid') : undefined;
  }

  protected extraError(field: string): string | undefined {
    const code = this.extraCodes()[field];

    return code === undefined ? undefined : this.text(field, code);
  }

  protected updateHp(event: Event): void {
    this.hp.set((event.target as HTMLInputElement).value);
  }

  /** The options of a choice field with their labels in the language of the page. */
  protected choices(field: ContactFormField): { value: string; label: string }[] {
    // read so that the labels follow a language change
    this.locale();

    return (field.options ?? []).map(option => ({
      value: option.value,
      label: this.transloco.translate(option.labelKey),
    }));
  }

  protected extraField(slot: ContactFormSlot): ContactFormField | undefined {
    return this.extraFields.find(field => slot === `extra.${field.name}`);
  }

  protected setExtra(field: string, value: string): void {
    this.extra.update(values => ({ ...values, [field]: value }));
  }

  /** The hint under the file control: the limits, or (before hydration) that files need JavaScript. */
  protected attachmentHint(): string {
    this.locale();
    const settings = this.attachments;

    if (settings === null || !this.hydrated()) {
      return this.transloco.translate('contact.attachments.needsJs');
    }

    return this.transloco.translate('contact.attachments.hint', {
      types: settings.types.map(type => type.toUpperCase()).join(', '),
      count: settings.maxFiles,
      size: formatBytes(settings.maxBytes),
    });
  }

  protected accept(types: readonly string[]): string {
    return attachmentAccept(types);
  }

  protected attachmentError(file: AttachedFile): string {
    this.locale();

    return this.transloco.translate(ATTACHMENT_ERRORS[file.reason ?? 'failed']);
  }

  protected formatSize(bytes: number): string {
    return formatBytes(bytes);
  }

  /** The files the visitor picked: each is checked here, then uploaded at once; a refusal stays in the list as text. */
  protected chooseFiles(picked: readonly File[]): void {
    if (this.attachments === null || !this.hydrated() || this.busy()) {
      return;
    }

    for (const file of picked) {
      const key = this.nextFile++;
      const reason = refuseAttachment(
        file,
        this.attachments,
        this.files().filter(item => item.state !== 'error').length,
      );

      this.files.update(items => [
        ...items,
        {
          key,
          name: file.name,
          size: file.size,
          state: reason === null ? 'uploading' : 'error',
          share: 0,
          ...(reason === null ? {} : { reason }),
        },
      ]);

      if (reason === null) {
        this.uploads = this.uploads.then(() => this.uploadFile(key, file));
      }
    }
  }

  /** Not while the form is being sent: what the list shows then is what goes out (issue 3012). */
  protected removeFile(key: number): void {
    if (this.busy()) return;

    const index = this.files().findIndex(item => item.key === key);
    this.files.update(items => items.filter(item => item.key !== key));
    afterNextRender(
      () => {
        const buttons =
          this.host.nativeElement.querySelectorAll<HTMLButtonElement>('.attachment-remove');
        const next = buttons[index] ?? buttons[buttons.length - 1];
        if (next) next.focus();
        else this.fileDrop()?.focus();
      },
      { injector: this.injector },
    );
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();

    if (!this.active() || this.busy() || this.blocked()) {
      return;
    }

    this.extraCodes.set({});
    this.outcome.set({ kind: 'idle' });
    await submit(this.form, {
      action: () => this.send(),
      onInvalid: () => this.focusFirstError(),
    });
  }

  private changeFile(key: number, change: Partial<AttachedFile>): void {
    this.files.update(items =>
      items.map(item => (item.key === key ? { ...item, ...change } : item)),
    );
  }

  private async uploadFile(key: number, file: File): Promise<void> {
    // a file the visitor removed while it waited for its turn is never sent
    if (!this.files().some(item => item.key === key)) {
      return;
    }

    try {
      const token = await this.freshToken();

      this.assertNotLeft();
      await new Promise<void>(resolve => {
        this.api
          .upload(file, token)
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe({
            next: event =>
              event.kind === 'progress'
                ? this.changeFile(key, { share: event.share })
                : this.changeFile(key, { state: 'done', share: 1, token: event.receipt.token }),
            error: (error: unknown) => {
              const refusal = toApiError(error);

              this.changeFile(key, {
                state: 'error',
                originRefused: isOriginRefused(refusal),
                reason:
                  refusal.status === 413
                    ? 'tooLarge'
                    : refusal.status === 422
                      ? 'type'
                      : refusal.status === 429
                        ? 'limited'
                        : refusal.code === 'storage_busy'
                          ? 'busy'
                          : 'failed',
              });
              resolve();
            },
            complete: () => resolve(),
          });
      });
    } catch {
      if (!this.destroyed) {
        this.changeFile(key, { state: 'error', reason: 'failed' });
      }
    }
  }

  private async send(): Promise<TreeValidationResult> {
    this.outcome.set({ kind: 'sending' });

    try {
      let token = await this.freshToken();
      let error = await this.post(token);

      if (error?.code === 'token_expired') {
        token = await this.refresh(token);
        error = await this.post(token);

        if (error?.code === 'token_expired') {
          this.outcome.set({ kind: 'expired' });

          return undefined;
        }
      }

      if (this.destroyed) {
        return undefined;
      }

      if (error === null) {
        this.sent.hand({ fields: this.sentFields(), sentAt: Date.now() });
        let arrived = false;

        try {
          arrived = await this.router.navigate([
            '/',
            this.locale(),
            ...pageSegments('contact/thanks', this.locale()),
          ]);
        } finally {
          // a way that ends elsewhere, or fails, leaves no entries for a later visit of the thanks page
          if (!arrived) {
            this.sent.take();
          }
        }

        this.outcome.set({ kind: 'idle' });

        return undefined;
      }

      return this.refused(error);
    } catch {
      if (!this.destroyed) {
        this.outcome.set({ kind: 'failed' });
      }

      return undefined;
    } finally {
      if (
        this.browser &&
        !this.destroyed &&
        ['failed', 'expired', 'rate-limited'].includes(this.outcome().kind)
      ) {
        afterNextRender(
          () => {
            const host = this.host.nativeElement;
            const button = host.querySelector<HTMLButtonElement>('button[type="submit"]');

            if (
              !this.destroyed &&
              button &&
              !button.disabled &&
              host.ownerDocument.activeElement === host.ownerDocument.body
            ) {
              button.focus();
            }
          },
          { injector: this.injector },
        );
      }
    }
  }

  /** The token of the page, or a fresh one when there is none or it is older than an hour. */
  private async freshToken(): Promise<FormToken> {
    const current = this.token();

    if (current === null) {
      return this.refresh(undefined);
    }

    return Math.floor(Date.now() / 1000) - current.ts > REFRESH_AFTER_S
      ? this.refresh(current)
      : current;
  }

  private async refresh(previous: FormToken | undefined): Promise<FormToken> {
    const token = await firstValueFrom(this.api.token(previous));

    this.assertNotLeft();
    this.adopt(token, previous?.ts0);

    return token;
  }

  /** Takes a token over; a new `ts0` starts the minimum time again, a kept one does not. */
  private adopt(token: FormToken | null, keptTs0?: number): void {
    this.token.set(token);

    if (this.browser && token !== null && token.ts0 !== keptTs0) {
      this.arrivedAt = performance.now();
    }
  }

  /** Ends a submission whose form the visitor has left; `send` catches it and, as the form is gone, shows nothing. */
  private assertNotLeft(): void {
    if (this.destroyed) {
      throw new Error('the form was left');
    }
  }

  /**
   * Waits out the minimum time and sends; the result is null on 202, otherwise the refusal. A form the visitor left
   * sends nothing: before the wait, after it (the wait is abandoned on destruction) and after a token refresh the
   * submission is ended, and a response that arrives late is dropped by the caller.
   */
  private async post(token: FormToken): Promise<ApiError | null> {
    this.assertNotLeft();

    const rest = MIN_TIME_MS - (this.arrivedAt === null ? 0 : performance.now() - this.arrivedAt);

    if (rest > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.abandonWait = null;
          resolve();
        }, rest);

        this.abandonWait = () => {
          clearTimeout(timer);
          reject(new Error('the form was left'));
        };
      });
    }

    this.assertNotLeft();

    try {
      const proof = await this.challenge.solve('contact', token);
      this.assertNotLeft();
      this.lastSent = {
        ...this.payload(token),
        ...(proof === undefined ? {} : { challenge: proof }),
      };
      await firstValueFrom(this.api.send(this.lastSent));

      return null;
    } catch (error: unknown) {
      return toApiError(error);
    }
  }

  private payload(token: FormToken): ContactRequest {
    const value = this.form().value();
    const subject = this.options.subject === false ? '' : value.subject.trim();

    return {
      name: value.name.trim(),
      email: value.email.trim(),
      subject: subject === '' ? undefined : subject,
      message: value.message,
      ...(this.requireAcknowledgement() ? { consent: value.consent } : {}),
      locale: this.locale(),
      hp: this.hp(),
      ...token,
      extra: this.extraFields.length > 0 ? this.extra() : undefined,
      attachments: this.attachmentTokens(),
    };
  }

  /** The tokens of the files the server kept; refused files are not part of the request. */
  private attachmentTokens(): string[] | undefined {
    const tokens = this.files().flatMap(file =>
      file.state === 'done' && file.token ? [file.token] : [],
    );

    return tokens.length > 0 ? tokens : undefined;
  }

  /** The filled-in fields as sent, labelled with the form's own label keys, in the order of the form. */
  private sentFields(): ContactSentField[] {
    const sent = this.lastSent;

    if (sent === null) {
      return [];
    }

    return this.slots
      .flatMap(slot => {
        const field = this.extraField(slot);
        if (field) {
          const value = sent.extra?.[field.name] ?? '';
          const option = field.options?.find(candidate => candidate.value === value);
          return [
            {
              label: field.labelKey,
              value: option ? this.transloco.translate(option.labelKey) : value,
            },
          ];
        }
        return slot === 'attachments' || slot.startsWith('extra.')
          ? []
          : [
              {
                label: slot === 'subject' ? 'contact.summary.subject' : `contact.form.${slot}`,
                value:
                  sent[slot as Exclude<ContactFormSlot, 'attachments' | `extra.${string}`>] ?? '',
              },
            ];
      })
      .filter(field => field.value.trim() !== '');
  }

  /** A refusal other than an expired token: the wait, the field rules or a generic notice. */
  private refused(error: ApiError): TreeValidationResult {
    if (isOriginRefused(error)) {
      this.outcome.set({ kind: 'idle' });
      return undefined;
    }
    if (error.status === 429) {
      this.outcome.set({
        kind: 'rate-limited',
        retryAfter: error.retryAfter ?? RETRY_AFTER_FALLBACK_S,
      });

      return undefined;
    }

    if (error.status !== 422 || error.violations.length === 0) {
      this.outcome.set({ kind: 'failed' });

      return undefined;
    }

    if (error.violations.some(violation => violation.field === 'attachments')) {
      // The tokens are single-use and tied to the form session: the files have to be attached again.
      this.files.set([]);
      this.outcome.set({ kind: 'attachments' });

      return undefined;
    }

    this.outcome.set({ kind: 'idle' });
    this.extraCodes.set(
      Object.fromEntries(
        error.violations.flatMap(violation =>
          violation.field.startsWith('extra.') && !IMPORT_CODES.has(violation.code)
            ? [[violation.field.slice('extra.'.length), violation.code as Code]]
            : [],
        ),
      ),
    );
    this.focusFirstError();

    return error.violations
      .filter(violation => isCoreField(violation.field))
      .map(violation => ({
        kind: violation.code,
        fieldTree: this.form[violation.field as CoreField],
      }));
  }

  private text(field: string, code: Code): string {
    // read so that the texts follow a language change
    this.locale();

    const limit: { min?: number; max?: number } =
      field in CONTACT_LIMITS ? CONTACT_LIMITS[field as keyof typeof CONTACT_LIMITS] : {};
    // a length rule of a field whose limit the form does not know (an extra field) is shown as "check this field"
    const known =
      Object.hasOwn(ERROR_KEYS, code) &&
      (code !== 'too_short' || limit.min !== undefined) &&
      (code !== 'too_long' || limit.max !== undefined);
    const key =
      field === 'consent'
        ? 'contact.error.consent'
        : field === 'email' && code === 'invalid'
          ? 'contact.error.email'
          : ERROR_KEYS[known ? code : 'invalid'];

    return this.transloco.translate(key, limit);
  }

  /** After the errors are rendered, the first invalid control gets the focus. */
  private focusFirstError(): void {
    if (this.browser) {
      setTimeout(() => {
        const first = this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]');
        (first?.querySelector<HTMLElement>('input:not(:disabled)') ?? first)?.focus();
      });
    }
  }
}
