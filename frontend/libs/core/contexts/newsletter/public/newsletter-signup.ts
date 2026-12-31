import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  PLATFORM_ID,
  afterNextRender,
  afterRenderEffect,
  input,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  type TreeValidationResult,
  email,
  form,
  maxLength,
  required,
  schema,
  submit,
  validate,
} from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { type ApiError, type FormToken, toApiError } from '@basic/api';
import {
  Alert,
  Button,
  type ButtonVariant,
  Skeleton,
  Checkbox,
  FormFieldWrapper,
  Input,
  RateLimitNotice,
  injectLocale,
} from '@basic/components';
import {
  NEWSLETTER_LIMITS,
  NewsletterApi,
  type PublicNewsletterList,
} from '@basic/contexts/newsletter/api';
import { LEGAL_SLUGS } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { catchError, filter, firstValueFrom, of, take } from 'rxjs';

import { NewsletterOffer } from './newsletter-offer';

interface SignupModel {
  name: string;
  email: string;
  consent: boolean;
}

type Outcome =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'done' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'expired' }
  | { readonly kind: 'rate-limited'; readonly retryAfter: number };

/** The minimum age of the token's `ts0` the server demands (R-95-11), measured from the token's arrival. */
const MIN_TIME_MS = 3200;
const RETRY_AFTER_FALLBACK_S = 60;

const signupSchema = schema<SignupModel>(path => {
  required(path.email);
  email(path.email);
  maxLength(path.email, NEWSLETTER_LIMITS.email.max);
  required(path.consent);
  validate(path.name, ({ value }) => {
    const raw = value();
    const name = raw.replace(/^\p{Zs}+|\p{Zs}+$/gu, '').normalize('NFC');
    // Keep controls out before trimming; the server remains authoritative for Unicode bounds.
    const invalid =
      /[\p{Cc}\p{Cn}\p{Co}\p{Cs}\p{Zl}\p{Zp}]|(?![\u200C\u200D])\p{Cf}/u.test(raw) ||
      /(?<![\p{L}\p{M}])[\u200C\u200D]|[\u200C\u200D](?![\p{L}\p{M}])/u.test(raw) ||
      [...name].length > NEWSLETTER_LIMITS.name.max ||
      (name !== '' && !/[\p{L}\p{N}]/u.test(name));
    return invalid ? { kind: 'invalid' } : undefined;
  });
});

/**
 * The newsletter sign-up (R-30-17): an opt-in component that a build-out places in the footer slot or on any page. It
 * asks for the address, optional name and consent, shows the consent text it will store as the text version, carries
 * the honeypot and signed form token, waits until the token is 3 seconds old and posts it to the API.
 * Every accepted sign-up shows the same neutral notice (check your mail), whether the address is new or known, so the
 * form reveals nothing about the list. The server render has a skeleton and a note for visitors without JavaScript.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Skeleton,
    Alert,
    Button,
    Checkbox,
    FormFieldWrapper,
    Input,
    RateLimitNotice,
    RouterLink,
    TranslocoPipe,
  ],
  selector: 'bx-newsletter-signup',
  host: { ngSkipHydration: 'true' },
  styleUrl: './newsletter-signup.scss',
  templateUrl: './newsletter-signup.html',
})
export class NewsletterSignup {
  private readonly offer = inject(NewsletterOffer);
  protected readonly active = computed(() => this.offer.available() || this.offer.loading());
  public readonly buttonVariant = input<ButtonVariant>('primary');
  /** The number of public lists the server render knows; the placeholder reserves the topic picker for two or more. */
  public readonly listCount = input(0);
  protected readonly placeholderLists = computed(() =>
    Array.from({ length: this.listCount() > 1 ? this.listCount() : 0 }, (_, index) => index),
  );
  protected readonly locale = injectLocale();
  protected readonly privacy = computed(() => [
    '/',
    this.locale(),
    LEGAL_SLUGS.privacy[this.locale()],
  ]);
  protected readonly form = form(
    signal<SignupModel>({ name: '', email: '', consent: false }),
    signupSchema,
  );
  protected readonly hp = signal('');
  protected readonly lists = this.offer.lists;
  protected readonly loadingLists = this.offer.loading;
  protected readonly ticked = signal<readonly string[]>([]);
  protected readonly token = signal<FormToken | null>(null);
  protected readonly outcome = signal<Outcome>({ kind: 'idle' });
  protected readonly busy = computed(() => this.outcome().kind === 'sending');
  /** The server render carries a skeleton and a noscript fallback. */
  protected readonly hydrated = signal(false);

  private readonly api = inject(NewsletterApi);
  private readonly transloco = inject(TranslocoService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private arrivedAt: number | null = null;

  constructor() {
    afterNextRender(() => {
      if (!this.browser) return;
      this.hydrated.set(true);
      const Observer = this.host.nativeElement.ownerDocument.defaultView?.IntersectionObserver;
      if (!Observer) {
        this.load();
        return;
      }
      const observer = new Observer(
        entries => {
          if (entries.some(entry => entry.isIntersecting)) {
            observer.disconnect();
            this.load();
          }
        },
        { rootMargin: '300px' },
      );
      observer.observe(this.host.nativeElement);
      this.destroyRef.onDestroy(() => observer.disconnect());
    });
    afterRenderEffect(() => {
      if (this.outcome().kind === 'done')
        this.host.nativeElement.querySelector<HTMLElement>('.success')?.focus();
    });
  }

  private load(): void {
    this.offer.availability
      .pipe(
        filter(offer => offer.available),
        take(1),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.loadActive());
  }

  private loadActive(): void {
    this.api
      .token()
      .pipe(
        catchError(() => of(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(token => this.adopt(token));
  }

  protected nameOf(list: PublicNewsletterList): string {
    return list.names[this.locale()] ?? list.names['en'] ?? list.key;
  }

  protected tick(id: string, on: boolean): void {
    this.ticked.update(ids => (on ? [...ids, id] : ids.filter(item => item !== id)));
  }

  protected updateHp(event: Event): void {
    this.hp.set((event.target as HTMLInputElement).value);
  }

  protected error(field: keyof SignupModel): string | undefined {
    this.locale();
    const state = this.form[field]();

    if (!state.touched() || state.errors().length === 0) {
      return undefined;
    }

    return this.transloco.translate(
      field === 'consent'
        ? 'newsletter.signup.error.consent'
        : field === 'name'
          ? 'newsletter.signup.error.name'
          : state.errors()[0]?.kind === 'required'
            ? 'newsletter.signup.error.required'
            : 'newsletter.signup.error.email',
    );
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();

    if (!this.active() || this.busy() || this.loadingLists()) {
      return;
    }

    this.outcome.set({ kind: 'idle' });
    await submit(this.form, { action: () => this.send() });
    const invalid = this.form.email().invalid()
      ? 'email'
      : this.form.name().invalid()
        ? 'name'
        : this.form.consent().invalid()
          ? 'consent'
          : null;
    if (invalid)
      this.host.nativeElement.querySelector<HTMLElement>('input[name="' + invalid + '"]')?.focus();
  }

  private async send(): Promise<TreeValidationResult> {
    this.outcome.set({ kind: 'sending' });

    try {
      let token = this.token() ?? (await this.refresh(undefined));
      let error = await this.post(token);

      if (error?.code === 'token_expired') {
        token = await this.refresh(token);
        error = await this.post(token);
      }

      if (error?.status === 422 && error.violations.some(item => item.field === 'name')) {
        this.outcome.set({ kind: 'idle' });
        return [{ kind: 'invalid', fieldTree: this.form.name }];
      }
      this.outcome.set(this.outcomeOf(error));
    } catch {
      this.outcome.set({ kind: 'failed' });
    }

    return undefined;
  }

  private outcomeOf(error: ApiError | null): Outcome {
    if (error === null) {
      return { kind: 'done' };
    }

    if (error.status === 429) {
      return { kind: 'rate-limited', retryAfter: error.retryAfter ?? RETRY_AFTER_FALLBACK_S };
    }

    return error.code === 'token_expired' ? { kind: 'expired' } : { kind: 'failed' };
  }

  private async refresh(previous: FormToken | undefined): Promise<FormToken> {
    const token = await firstValueFrom(this.api.token(previous));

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

  /** The text next to the box: what the visitor agrees to, as stored (a hash of it) with the consent. */
  private consentText(): string {
    return `${this.transloco.translate('newsletter.signup.consent')} ${this.transloco.translate('newsletter.signup.privacy')}`;
  }

  private async post(token: FormToken): Promise<ApiError | null> {
    const rest = MIN_TIME_MS - (this.arrivedAt === null ? 0 : performance.now() - this.arrivedAt);

    if (rest > 0) {
      await new Promise<void>(resolve => setTimeout(resolve, rest));
    }

    const lists = this.lists().length === 1 ? this.lists().map(list => list.id) : this.ticked();

    try {
      await firstValueFrom(
        this.api.subscribe({
          email: this.form().value().email.trim(),
          name: this.form().value().name.trim(),
          consent: this.form().value().consent,
          consentText: this.consentText(),
          locale: this.locale(),
          hp: this.hp(),
          ...(lists.length > 0 ? { lists } : {}),
          ...token,
        }),
      );

      return null;
    } catch (error: unknown) {
      return toApiError(error);
    }
  }
}
