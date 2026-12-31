import {
  afterNextRender,
  computed,
  DestroyRef,
  Directive,
  ElementRef,
  ErrorHandler,
  InjectionToken,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { form, required, submit, type ValidationError } from '@angular/forms/signals';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import {
  AuthApi,
  type FormToken,
  isOriginRefused,
  type SetPasswordRequest,
  SiteApi,
  toApiError,
} from '@basic/api';
import { isMissingChunk, StaleBuild } from '@basic/features/stale-build';
import { DEFAULT_LOCALE, isLocale, pageSegments } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';
import { filter, firstValueFrom, type Observable, take } from 'rxjs';

import { AuthFormToken } from './auth-form-token';
import { LinkMemory } from './link-memory';
import { PASSWORD_MAX, PASSWORD_MIN, passwordErrorKey, passwordLength } from './password-error';

/** The admin preserves its shipped behaviour; customer pages wait for hydration and allow retrying a failed check. */
interface PublicPasswordEntry {
  check(token: string, guard: FormToken, hp: string, confirm: boolean): Observable<void>;
  confirm(request: SetPasswordRequest): Observable<void>;
}
export const PUBLIC_PASSWORD_ENTRY = new InjectionToken<PublicPasswordEntry>(
  'Public password entry',
);
export type LinkPurpose = 'reset' | 'invite' | 'confirm';
type Outcome =
  | {
      readonly kind:
        | 'idle'
        | 'checking'
        | 'sending'
        | 'invalid'
        | 'unchecked'
        | 'failed'
        | 'check-failed'
        | 'closed';
    }
  | { readonly kind: 'rate-limited' | 'check-limited'; readonly retryAfter: number };

@Directive()
export class SetPasswordFlow {
  private readonly entry = inject(PUBLIC_PASSWORD_ENTRY, { optional: true });
  protected readonly publicEntry = this.entry !== null;
  protected readonly min = PASSWORD_MIN;
  protected readonly max = PASSWORD_MAX;
  protected readonly purpose: LinkPurpose;
  protected readonly form = form(signal({ password: '' }), path => {
    required(path.password);
    passwordLength(path.password);
  });
  protected readonly hp = signal('');
  protected readonly outcome = signal<Outcome>({ kind: 'idle' });
  protected readonly busy = computed(() => this.outcome().kind === 'sending');
  protected readonly token: AuthFormToken;
  protected readonly registrationMode = signal<'open' | 'invitation' | 'off'>('off');

  private readonly site = inject(SiteApi);
  private readonly api = inject(AuthApi);
  private readonly router = inject(Router);
  private readonly errors = inject(ErrorHandler);
  private readonly stale = inject(StaleBuild);
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  /** The token of the link, only in memory. */
  private readonly link: string;
  private readonly memory = inject(LinkMemory);

  constructor() {
    const route = inject(ActivatedRoute);

    this.purpose =
      route.snapshot.data['purpose'] === 'confirm'
        ? 'confirm'
        : route.snapshot.data['purpose'] === 'invite'
          ? 'invite'
          : 'reset';
    const incoming = route.snapshot.queryParamMap.get('token')?.trim() ?? '';
    this.link = this.publicEntry ? this.memory.read(this.purpose, incoming) : incoming;
    this.token = new AuthFormToken(
      this.api,
      this.publicEntry && this.purpose === 'reset' ? 'account-reset' : this.purpose,
    );
    // once the opening navigation is done, the address loses its query without a new history entry
    if (!this.publicEntry)
      this.router.events
        .pipe(
          filter(event => event instanceof NavigationEnd),
          take(1),
          takeUntilDestroyed(),
        )
        .subscribe(() => void this.router.navigate([], { relativeTo: route, replaceUrl: true }));

    const initialize = (): void => {
      if (this.link === '') {
        this.outcome.set({ kind: 'invalid' });
        this.focus(this.publicEntry ? 'h1' : '.done');
        return;
      }
      this.check();
    };
    if (this.publicEntry) {
      this.outcome.set({ kind: 'checking' });
      afterNextRender(() => {
        void this.router.navigate([], {
          relativeTo: route,
          replaceUrl: true,
          queryParamsHandling: 'merge',
          queryParams: { token: null },
        });
        initialize();
      });
    } else {
      initialize();
      afterNextRender(() => this.focus('input[type="password"]'));
    }
    this.destroyRef.onDestroy(() => this.form.password().value.set(''));
  }

  /**
   * A dead link shows its page at once; a check answered 429 shows the wait instead of the form (the link is not
   * judged); any other failed check leaves the form, the send decides.
   */
  protected check(): void {
    this.outcome.set({ kind: 'checking' });
    const request = this.entry
      ? this.checkPublic(this.entry)
      : firstValueFrom(
          this.purpose === 'invite'
            ? this.api.checkInvitation(this.link)
            : this.api.checkPasswordReset(this.link),
          { defaultValue: undefined },
        );
    void request.then(() => this.ready()).catch((error: unknown) => this.checkFailed(error));
  }

  private async checkPublic(entry: PublicPasswordEntry): Promise<void> {
    if (this.purpose === 'invite') {
      await firstValueFrom(this.api.checkInvitation(this.link), { defaultValue: undefined });
      return;
    }
    if (this.purpose === 'confirm') {
      const site = await firstValueFrom(this.site.get());
      this.registrationMode.set(site.account?.registration ?? 'off');
      if (site.account?.registration !== 'open') {
        this.outcome.set({ kind: 'closed' });
        this.focus('h1');
        return;
      }
    }
    await this.token.send(guard =>
      firstValueFrom(entry.check(this.link, guard, this.hp(), this.purpose === 'confirm'), {
        defaultValue: undefined,
      }),
    );
  }

  private checkFailed(error: unknown): void {
    if (this.destroyRef.destroyed) return;
    const failure = toApiError(error);
    if (failure.status === 410) {
      this.outcome.set({ kind: 'invalid' });
      this.focus(this.publicEntry ? 'h1' : '.done');
    } else if (this.publicEntry && failure.status === 409) {
      void this.closed();
    } else if (failure.status === 429) {
      this.outcome.set({ kind: 'check-limited', retryAfter: failure.retryAfter ?? 60 });
      if (this.publicEntry) this.focus('.outcome');
    } else if (isOriginRefused(error)) {
      this.outcome.set({ kind: 'idle' });
      this.token.load();
    } else if (this.publicEntry) {
      this.outcome.set({ kind: 'check-failed' });
      this.focus('.outcome');
    } else {
      this.ready();
    }
  }

  private async closed(): Promise<void> {
    const site = await firstValueFrom(this.site.refresh()).catch(() => null);
    if (this.destroyRef.destroyed) return;
    this.registrationMode.set(site?.account?.registration ?? 'off');
    this.outcome.set({ kind: 'closed' });
    this.focus('h1');
  }

  private ready(): void {
    if (this.destroyRef.destroyed || this.outcome().kind === 'closed') return;
    this.outcome.set({ kind: 'idle' });
    this.token.load();
    if (!this.publicEntry) this.focus('input[type="password"]');
  }

  protected error(): string | undefined {
    const key = passwordErrorKey(this.form.password());

    this.lang();

    return key === undefined
      ? undefined
      : this.transloco.translate(key, { min: PASSWORD_MIN, max: PASSWORD_MAX });
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();

    if (this.busy()) {
      return;
    }

    await submit(this.form, {
      action: () => this.send(),
      onInvalid: () => this.focus('[aria-invalid="true"]'),
    });
  }

  private async send(): Promise<ValidationError.WithOptionalFieldTree[] | undefined> {
    this.outcome.set({ kind: 'sending' });

    try {
      await this.token.send(token =>
        firstValueFrom(
          this.redeem({
            token: this.link,
            password: this.form.password().value(),
            hp: this.hp(),
            ...token,
          }),
          { defaultValue: undefined },
        ),
      );
    } catch (error: unknown) {
      if (this.destroyRef.destroyed) return undefined;
      const failure = toApiError(error);
      if (this.publicEntry && failure.status === 409) {
        await this.closed();
        return undefined;
      }

      if (isOriginRefused(failure)) {
        this.outcome.set({ kind: 'idle' });
        return undefined;
      }
      this.outcome.set(
        failure.status === 410
          ? { kind: 'invalid' }
          : failure.status === 429
            ? { kind: 'rate-limited', retryAfter: failure.retryAfter ?? 60 }
            : failure.code === 'password_check_unavailable'
              ? { kind: 'unchecked' }
              : failure.violations.length > 0
                ? { kind: 'idle' }
                : { kind: 'failed' },
      );
      // the dead-link page or the field the server refused takes the focus, so a screen reader hears the change
      this.focus(
        this.publicEntry
          ? failure.status === 410
            ? 'h1'
            : failure.violations.length > 0
              ? '[aria-invalid="true"]'
              : '.outcome'
          : failure.status === 410
            ? '.done'
            : '[aria-invalid="true"]',
      );

      return failure.violations.map(violation => ({
        kind: 'server',
        message: violation.code,
        fieldTree: this.form.password,
      }));
    }

    if (this.destroyRef.destroyed) return undefined;
    if (this.publicEntry) this.memory.clear(this.purpose, this.link);

    try {
      await this.router.navigateByUrl(
        this.publicEntry
          ? this.accountPath('sign-in') +
              '?notice=' +
              (this.purpose === 'confirm' ? 'confirmed' : 'passwordSet')
          : '/login?notice=passwordSet',
      );
    } catch (error: unknown) {
      if (isMissingChunk(error)) {
        if (!(await this.stale.leaving()) && !this.destroyRef.destroyed) {
          this.outcome.set({ kind: 'idle' });
        }
      } else {
        if (!this.destroyRef.destroyed) {
          this.outcome.set({ kind: 'idle' });
        }
        this.errors.handleError(error);
      }
    }

    return undefined;
  }

  private redeem(request: SetPasswordRequest): ReturnType<AuthApi['resetPassword']> {
    return this.purpose === 'confirm' && this.entry
      ? this.entry.confirm(request)
      : this.purpose === 'invite'
        ? this.api.acceptInvitation(request)
        : this.api.resetPassword(request);
  }

  protected accountPath(page: string): string {
    const lang = this.transloco.getActiveLang();
    const locale = isLocale(lang) ? lang : DEFAULT_LOCALE;
    return '/' + locale + '/' + pageSegments('account/' + page, locale).join('/');
  }

  protected focus(selector: string): void {
    setTimeout(() => {
      if (this.destroyRef.destroyed) return;
      const target = this.host.querySelector<HTMLElement>(
        selector === '.outcome' ? '.outcome [role]' : selector,
      );
      if (selector === '.outcome') target?.setAttribute('tabindex', '-1');
      target?.focus();
    });
  }
}
