import {
  afterNextRender,
  computed,
  DestroyRef,
  Directive,
  ElementRef,
  ErrorHandler,
  effect,
  Injector,
  inject,
  signal,
} from '@angular/core';
import {
  email,
  form,
  required,
  submit,
  type ValidationError,
  validate,
} from '@angular/forms/signals';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthApi, isOriginRefused, toApiError } from '@basic/api';
import { AuthFormToken, clearRefusedPassword, safeReturnTo } from '@basic/contexts/accounts/shared';
import { CustomerAccountApi } from '@basic/contexts/customers/api';
import { isMissingChunk, StaleBuild } from '@basic/features/stale-build';
import { isLocale, LANGUAGE_NAMES, migratedAccountPath, pagePaths } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { AccountState } from '../../../templates/public-shell/account-state';

import { CustomerPolicy } from './customer-policy';

type State =
  | { readonly kind: 'idle' | 'sending' | 'sent' | 'closed' | 'failed' | 'refused' | 'unavailable' }
  | { readonly kind: 'rate-limited'; readonly retryAfter: number };

/** Shared submission mechanics of the three public forms. Each page supplies its approved composition. */
@Directive()
export class CustomerForm {
  protected readonly remember = signal(false);
  protected readonly policy = inject(CustomerPolicy);
  protected readonly languageNames = LANGUAGE_NAMES;
  private readonly route = inject(ActivatedRoute);
  protected readonly kind = this.route.snapshot.data['form'] as 'sign-in' | 'register' | 'forgot';
  protected readonly form = form(signal({ email: '', name: '', password: '' }), path => {
    required(path.email);
    email(path.email);
    validate(path.email, ({ value }) => (value().length > 254 ? { kind: 'maxLength' } : undefined));
    validate(path.name, ({ value }) =>
      [...value()].length > 100 ? { kind: 'maxLength' } : undefined,
    );
    if (this.kind === 'sign-in') required(path.password);
  });
  protected readonly hp = signal('');
  protected readonly outcome = signal<State>({ kind: 'idle' });
  protected readonly busy = computed(() => this.outcome().kind === 'sending');
  protected readonly address = signal('');
  protected readonly notice = this.noticeKey();
  protected readonly signInErrors = {
    refused: { title: 'auth.login.refused.title', text: 'auth.login.refused.text' },
    unavailable: { title: 'auth.login.unavailable.title', text: 'auth.login.unavailable.text' },
  };
  private readonly texts = inject(TranslocoService);
  private readonly auth = inject(AuthApi);
  private readonly api = inject(CustomerAccountApi);
  private readonly account = inject(AccountState);
  private readonly router = inject(Router);
  private readonly errors = inject(ErrorHandler);
  private readonly stale = inject(StaleBuild);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly token = new AuthFormToken(
    this.auth,
    this.kind === 'sign-in'
      ? 'account-login'
      : this.kind === 'register'
        ? 'register'
        : 'account-forgot',
  );

  constructor() {
    const injector = inject(Injector);
    afterNextRender(() => {
      if (this.kind !== 'register') {
        this.token.load();
        return;
      }
      effect(
        () => {
          if (this.policy.open()) this.token.load();
        },
        { injector },
      );
    });
    if (this.kind === 'sign-in')
      afterNextRender(() => {
        effect(
          () => {
            if (
              !this.account.ready() ||
              !this.account.signedIn() ||
              this.route.snapshot.queryParamMap.get('notice') === 'emailChanged'
            )
              return;
            const returnTo = this.account.permissions().includes('account.access')
              ? this.returnTo()
              : null;
            const target = returnTo ?? this.policy.path('account/profile');
            void this.router.navigateByUrl(target);
          },
          { injector },
        );
      });
    this.destroy.onDestroy(() => this.form.password().value.set(''));
  }

  protected error(field: 'email' | 'name' | 'password'): string | undefined {
    const state = this.form[field]();
    if (!state.touched() || !state.invalid()) return undefined;
    const key =
      field === 'password'
        ? 'auth.login.error.password'
        : field === 'name'
          ? 'account.register.error.name'
          : state.errors().some(error => error.kind === 'maxLength' || error.message === 'too_long')
            ? 'account.register.error.email'
            : 'auth.login.error.email';
    return this.texts.translate(key);
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    if (this.kind === 'register' && !this.policy.open()) {
      this.outcome.set({ kind: 'closed' });
      return;
    }
    await submit(this.form, {
      action: () => this.send(),
      onInvalid: () => this.focus('[aria-invalid="true"]'),
    });
  }

  protected again(): void {
    this.outcome.set({ kind: 'idle' });
    this.focus('input[type="email"]');
  }

  private async send(): Promise<ValidationError.WithOptionalFieldTree[] | undefined> {
    this.outcome.set({ kind: 'sending' });
    const values = this.form().value();
    const epoch = this.account.generation();
    let signedIn = false;
    try {
      await this.token.send(async guard => {
        const request = { email: values.email.trim(), hp: this.hp(), ...guard };
        if (this.kind === 'sign-in') {
          const me = await firstValueFrom(
            this.auth.login({ ...request, password: values.password, remember: this.remember() }),
          );
          if (!this.destroy.destroyed && this.account.adopt(me, epoch)) {
            signedIn = true;
          } else if (!this.destroy.destroyed) {
            this.outcome.set({ kind: 'idle' });
          }
        } else if (this.kind === 'register') {
          await firstValueFrom(
            this.api.register({
              ...request,
              name: values.name.trim(),
              locale: this.policy.locale(),
            }),
            { defaultValue: undefined },
          );
        } else {
          await firstValueFrom(this.auth.forgotPassword(request), { defaultValue: undefined });
        }
      });
      if (!this.destroy.destroyed && this.kind !== 'sign-in') {
        this.address.set(values.email.trim());
        this.outcome.set({ kind: 'sent' });
      }
    } catch (error: unknown) {
      if (this.destroy.destroyed) return undefined;
      const failure = toApiError(error);
      if (isOriginRefused(failure)) {
        // the origin notice of the page says what is wrong and takes the focus; the form adds no text of its own
        this.outcome.set({ kind: 'idle' });
        return undefined;
      }
      if (this.kind === 'register' && failure.status === 409) {
        await this.policy.refresh();
        if (!this.destroy.destroyed) this.outcome.set({ kind: 'closed' });
        return undefined;
      }
      this.outcome.set(
        failure.status === 429
          ? { kind: 'rate-limited', retryAfter: failure.retryAfter ?? 60 }
          : this.kind === 'sign-in'
            ? { kind: failure.status === 0 || failure.status >= 500 ? 'unavailable' : 'refused' }
            : { kind: failure.violations.length > 0 ? 'idle' : 'failed' },
      );
      if (this.kind === 'sign-in') clearRefusedPassword(this.form.password, failure.status);
      this.focus(failure.violations.length > 0 ? '[aria-invalid="true"]' : '.outcome');
      return failure.violations.flatMap(violation =>
        violation.field === 'name' || violation.field === 'email'
          ? [{ kind: 'server', message: violation.code, fieldTree: this.form[violation.field] }]
          : [],
      );
    }

    if (signedIn && !this.destroy.destroyed) {
      try {
        await this.router.navigateByUrl(this.returnTo() ?? this.policy.path('account/profile'));
      } catch (error: unknown) {
        if (isMissingChunk(error)) {
          if (!(await this.stale.leaving()) && !this.destroy.destroyed) {
            this.outcome.set({ kind: 'idle' });
          }
        } else {
          if (!this.destroy.destroyed) {
            this.outcome.set({ kind: 'idle' });
          }
          this.errors.handleError(error);
        }
      }
    }

    return undefined;
  }

  private returnTo(): string | null {
    const value = safeReturnTo(
      this.route.snapshot.queryParamMap.get('returnTo'),
      '/',
      this.policy.path('account/sign-in').slice(1),
    );
    if (value === null) return null;
    const path = new URL(value, 'https://website.invalid').pathname
      .split('/')
      .map(part => decodeURIComponent(part.split(';')[0] ?? ''));
    const pathname = path.join('/');
    const normalized = migratedAccountPath(pathname) ?? pathname;
    const destination = normalized.split('/').slice(2).join('/').replace(/\/$/, '');
    return isLocale(path[1]) &&
      !['login', 'account', ...pagePaths('account/sign-in')].includes(destination)
      ? (migratedAccountPath(value) ?? value)
      : null;
  }

  private noticeKey(): string | null {
    const notice = this.route.snapshot.queryParamMap.get('notice');
    const keys: Record<string, string> = {
      confirmed: 'account.signIn.confirmed',
      emailChanged: 'account.signIn.emailChanged',
      account: 'account.signIn.required',
      ended: 'auth.login.notice.ended',
      signedOut: 'auth.login.notice.signedOut',
      passwordSet: 'auth.login.notice.passwordSet',
    };
    return notice === null ? null : (keys[notice] ?? null);
  }

  private focus(selector: string): void {
    setTimeout(() => {
      if (this.destroy.destroyed) return;
      const target = this.host.querySelector<HTMLElement>(
        selector === '.outcome' ? '.outcome [role]' : selector,
      );
      if (selector === '.outcome') target?.setAttribute('tabindex', '-1');
      target?.focus();
    });
  }
}
