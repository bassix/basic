import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  ErrorHandler,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { email, form, required, submit } from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthApi, type FormToken, isOriginRefused, toApiError } from '@basic/api';
import {
  Alert,
  BusyFields,
  Button,
  Checkbox,
  FormFieldWrapper,
  Input,
  RateLimitNotice,
} from '@basic/components';
import { isMissingChunk, StaleBuild } from '@basic/features/stale-build';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { AuthFormToken } from '../../shared/auth-form-token';
import { AuthFormTrap } from '../../shared/auth-form-trap/auth-form-trap';
import { clearRefusedPassword } from '../../shared/refused-password';
import { safeReturnTo } from '../../shared/return-to';

import { AdminAuthPage } from './admin-auth-page';
import { AdminSession } from './admin-session';

type Outcome =
  | { readonly kind: 'idle' | 'sending' | 'refused' | 'unavailable' }
  | { readonly kind: 'rate-limited'; readonly retryAfter: number };

const RETRY_AFTER_FALLBACK_S = 60;
const NOTICES = new Set(['ended', 'signedOut', 'passwordSet', 'emailChanged']);

/**
 * The sign-in page of the admin (R-32-13) in the auth shell: e-mail and password (Signal Forms), the honeypot and the
 * `login` form token (R-95-10/11; refreshed when older than an hour, fetched anew once after `token_expired`). Every
 * refusal of the credentials shows the same message (R-95-15), 429 the wait (R-95-12). After sign-in it opens the
 * requested page (`returnTo`, same-app paths only) or the dashboard.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BusyFields,
    AdminAuthPage,
    Alert,
    AuthFormTrap,
    Button,
    Checkbox,
    FormFieldWrapper,
    Input,
    RateLimitNotice,
    RouterLink,
    TranslocoPipe,
  ],
  selector: 'bx-admin-login',
  styleUrl: './admin-auth.scss',
  templateUrl: './admin-login.html',
})
export class AdminLogin {
  protected readonly form = form(signal({ email: '', password: '' }), path => {
    required(path.email);
    email(path.email);
    required(path.password);
  });
  protected readonly remember = signal(false);
  protected readonly hp = signal('');
  protected readonly token = new AuthFormToken(inject(AuthApi), 'login');
  protected readonly outcome = signal<Outcome>({ kind: 'idle' });
  protected readonly busy = computed(() => this.outcome().kind === 'sending');
  protected readonly notice: string | null;

  private readonly session = inject(AdminSession);
  private readonly router = inject(Router);
  private readonly errors = inject(ErrorHandler);
  private readonly stale = inject(StaleBuild);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$);
  private readonly returnTo: string | null;
  private destroyed = false;

  constructor() {
    const query = inject(ActivatedRoute).snapshot.queryParamMap;
    const notice = query.get('notice');

    this.notice = notice !== null && NOTICES.has(notice) ? notice : null;
    this.returnTo = safeReturnTo(query.get('returnTo'), '/admin/', 'login');
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
    afterNextRender(() => this.focus('input[type="email"]'));
    this.token.load();
  }

  /** The error text of a field once the person left it or tried to sign in. */
  protected error(field: 'email' | 'password'): string | undefined {
    const state = this.form[field]();

    if (!state.touched() || state.errors().length === 0) {
      return undefined;
    }

    this.lang();

    return this.transloco.translate(
      field === 'email' ? 'auth.login.error.email' : 'auth.login.error.password',
    );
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

  private async send(): Promise<undefined> {
    this.outcome.set({ kind: 'sending' });

    try {
      await this.token.send(token => this.session.signIn(this.request(token)));
    } catch (error: unknown) {
      if (isOriginRefused(error)) {
        // the origin notice names the address to use and takes the focus; no "wrong credentials" text
        if (!this.destroyed) this.outcome.set({ kind: 'idle' });
        return undefined;
      }
      this.refused(toApiError(error).status, toApiError(error).retryAfter);
      return undefined;
    }

    if (this.destroyed) {
      return undefined;
    }

    try {
      await this.router.navigateByUrl(this.returnTo ?? '/');
    } catch (error: unknown) {
      // wait for the server check on a missing chunk; keep sending only while leaving
      if (isMissingChunk(error)) {
        if (!(await this.stale.leaving()) && !this.destroyed) {
          this.outcome.set({ kind: 'idle' });
        }
      } else {
        if (!this.destroyed) {
          this.outcome.set({ kind: 'idle' });
        }
        this.errors.handleError(error);
      }
    }

    return undefined;
  }

  private request(token: FormToken): Parameters<AdminSession['signIn']>[0] {
    const { email: address, password } = this.form().value();

    return { email: address.trim(), password, remember: this.remember(), hp: this.hp(), ...token };
  }

  /**
   * One message for every refusal of the credentials (and of the token), the wait on 429, and a notice that the
   * sign-in cannot be reached; the alert announces itself and the focus goes back to the e-mail field.
   */
  private refused(status: number, retryAfter: number | undefined): void {
    if (this.destroyed) {
      return;
    }

    this.outcome.set(
      status === 429
        ? { kind: 'rate-limited', retryAfter: retryAfter ?? RETRY_AFTER_FALLBACK_S }
        : status === 0 || status >= 500
          ? { kind: 'unavailable' }
          : { kind: 'refused' },
    );
    clearRefusedPassword(this.form.password, status);
    this.focus('input[type="email"]');
  }

  private focus(selector: string): void {
    setTimeout(() => this.host.querySelector<HTMLElement>(selector)?.focus());
  }
}
