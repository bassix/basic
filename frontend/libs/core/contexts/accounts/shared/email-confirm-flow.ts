import {
  afterNextRender,
  DestroyRef,
  Directive,
  ElementRef,
  ErrorHandler,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  type AccountEntry,
  type AdminMe,
  AuthApi,
  EmailChangeApi,
  type EmailChangeLink,
  isOriginRefused,
  SessionApi,
  toApiError,
} from '@basic/api';
import { ToastService } from '@basic/components';
import { isMissingChunk, StaleBuild } from '@basic/features/stale-build';
import { DEFAULT_LOCALE, isLocale, pageSegments } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { AuthFormToken } from './auth-form-token';
import { focusResult } from './focus-result';
import { LinkMemory } from './link-memory';

/** Link tokens are read after hydration, live only in task memory, and never enter a rendered property. */
@Directive()
export class EmailConfirmFlow {
  public readonly state = signal<
    | 'origin-refused'
    | 'checking'
    | 'ready'
    | 'sending'
    | 'invalid'
    | 'failed'
    | 'check-failed'
    | 'limited'
  >('checking');
  public readonly address = signal('');
  public readonly wait = signal(0);
  public readonly hp = signal('');
  public readonly guard = new AuthFormToken(inject(AuthApi), 'email-change');
  private readonly route = inject(ActivatedRoute);
  protected readonly entry: AccountEntry =
    this.route.snapshot.data['entry'] === 'admin' ? 'admin' : 'account';
  private readonly api = inject(EmailChangeApi);
  private readonly sessions = inject(SessionApi);
  private readonly memory = inject(LinkMemory);
  private readonly router = inject(Router);
  private readonly errors = inject(ErrorHandler);
  private readonly stale = inject(StaleBuild);
  private readonly texts = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly purpose = this.entry === 'admin' ? 'admin-email' : 'confirm-email';
  private link = '';
  public readonly back = this.entry === 'admin' ? '/profile' : this.path('account/profile');
  public readonly invalidText =
    this.entry === 'admin'
      ? 'account.link.email.staffInvalidText'
      : 'account.link.email.invalidText';
  public readonly backLabel =
    this.entry === 'admin' ? 'account.link.email.staffBack' : 'account.link.email.back';

  constructor() {
    afterNextRender(() => {
      this.link = this.memory.read(
        this.purpose,
        this.route.snapshot.queryParamMap.get('token')?.trim() ?? '',
      );
      void this.router.navigate([], {
        relativeTo: this.route,
        replaceUrl: true,
        queryParamsHandling: 'merge',
        queryParams: { token: null },
      });
      void this.check();
      focusResult(this.host, this.destroy, 'h1');
    });
    this.destroy.onDestroy(() => {
      this.link = '';
    });
  }

  public async check(): Promise<void> {
    if (this.destroy.destroyed) return;
    this.address.set('');
    if (this.link === '') {
      this.state.set('invalid');
      return;
    }
    this.state.set('checking');
    try {
      const target = await this.guard.send(guard =>
        firstValueFrom(this.api.check(this.entry, this.request(guard))),
      );
      if (this.destroy.destroyed) return;
      this.address.set(target.newEmail);
      this.state.set('ready');
    } catch (error: unknown) {
      this.refused(error, true);
    }
  }

  public async confirm(event: Event): Promise<void> {
    event.preventDefault();
    if (this.destroy.destroyed || !['ready', 'failed'].includes(this.state())) return;
    const token = this.link;
    const generation = this.sessionGeneration();
    this.state.set('sending');
    let target: string;
    try {
      await this.guard.send(guard =>
        firstValueFrom(this.api.confirm(this.entry, this.request(guard)), {
          defaultValue: undefined,
        }),
      );
      if (this.destroy.destroyed || generation !== this.sessionGeneration()) return;
      this.memory.clear(this.purpose, token);
      this.link = '';
      const me = await firstValueFrom(this.sessions.me()).catch(() => null);
      if (this.destroy.destroyed) return;
      if (generation !== this.sessionGeneration()) return;
      if (me?.email === this.address()) {
        await this.accept(me);
        if (this.destroy.destroyed || generation !== this.sessionGeneration()) return;
        this.toasts.show(this.texts.translate('account.area.email.confirmed'), {
          kind: 'success',
          snackbar: true,
        });
        target = this.entry === 'admin' ? '/profile' : this.path('account/profile');
      } else {
        target =
          (this.entry === 'admin' ? '/login' : this.path('account/sign-in')) +
          '?notice=emailChanged';
      }
    } catch (error: unknown) {
      this.refused(error, false);
      return;
    }

    try {
      await this.router.navigateByUrl(target);
    } catch (error: unknown) {
      if (isMissingChunk(error)) {
        if (!(await this.stale.leaving()) && !this.destroy.destroyed) {
          this.state.set('ready');
        }
      } else {
        if (!this.destroy.destroyed) {
          this.state.set('ready');
        }
        this.errors.handleError(error);
      }
    }
  }

  protected sessionGeneration(): number {
    return 0;
  }

  protected accept(_account: AdminMe): Promise<void> {
    return Promise.resolve();
  }

  private request(guard: Omit<EmailChangeLink, 'token' | 'hp'>): EmailChangeLink {
    if (this.destroy.destroyed) throw new Error('The confirmation page has been closed.');
    return { ...guard, token: this.link, hp: this.hp() };
  }

  private refused(error: unknown, checking: boolean): void {
    if (this.destroy.destroyed) return;
    const failure = toApiError(error);
    if (isOriginRefused(failure)) {
      this.state.set('origin-refused');
      return;
    }
    this.wait.set(failure.retryAfter ?? 60);
    this.state.set(
      failure.status === 410
        ? 'invalid'
        : failure.status === 429
          ? 'limited'
          : checking
            ? 'check-failed'
            : 'failed',
    );
    if (failure.status === 410) this.address.set('');
    focusResult(this.host, this.destroy, failure.status === 410 ? 'h1' : '.outcome [role]');
  }

  private path(page: string): string {
    const language = this.texts.getActiveLang();
    return (
      '/' +
      language +
      '/' +
      pageSegments(page, isLocale(language) ? language : DEFAULT_LOCALE).join('/')
    );
  }
}
