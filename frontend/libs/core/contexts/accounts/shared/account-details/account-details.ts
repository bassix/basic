import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  ErrorHandler,
  InjectionToken,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  FormField,
  form,
  maxLengthError,
  required,
  submit,
  type ValidationError,
  validate,
} from '@angular/forms/signals';
import { Router } from '@angular/router';
import { type AdminMe, AuthApi, isOriginRefused, MeApi, SessionApi, toApiError } from '@basic/api';
import {
  Alert,
  Badge,
  BusyFields,
  Button,
  Dialog,
  FormFieldWrapper,
  Input,
  ProfileSaveBar,
  SectionNav,
  Select,
  ToastService,
} from '@basic/components';
import { type AdminSession } from '@basic/contexts/accounts/admin/auth';
import { isMissingChunk, StaleBuild } from '@basic/features/stale-build';
import {
  KNOWN_LOCALES,
  LANGUAGE_NAMES,
  type Locale,
  pageSegments,
  SUPPORTED_LOCALES,
} from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import type {
  AdminSaveFailure,
  adminMutation,
} from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { AccountState } from '../../../../templates/public-shell/account-state';
import { AccountPassword } from '../account-password/account-password';
import { EmailChangeForm } from '../email-change-form/email-change-form';
import { focusResult } from '../focus-result';
import { OwnAccountQueue } from '../own-account-queue';
import { ProfileEditing } from '../profile-editing';
import { SignedInDevices } from '../signed-in-devices/signed-in-devices';

export const STAFF_PROFILE = new InjectionToken<{
  session: AdminSession;
  recovery: AdminSaveFailure;
  mutate: typeof adminMutation;
}>('Staff profile');
const NAME_MAX = 100;

/** The fields of the form. Every comparison goes through this list, so no field is forgotten in one of them. */
const FIELDS = ['displayName', 'locale'] as const;
type Field = (typeof FIELDS)[number];
interface Values {
  displayName: string;
  locale: Locale | 'website';
}

/** What the save would send for this field: spaces around a name are not a change. */
function entered(draft: Values, field: Field): string {
  return field === 'displayName' ? draft.displayName.trim() : draft[field];
}

/** Optimistic saves use exactly the version that populated the draft; conflicts never overwrite a newer account. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown)': 'shortcut($event)',
    '[class.staff]': 'staff !== null',
    '(window:beforeunload)': 'unload($event)',
  },
  imports: [
    BusyFields,
    Alert,
    Badge,
    SectionNav,
    ProfileSaveBar,
    SignedInDevices,
    AccountPassword,
    EmailChangeForm,
    Button,
    Dialog,
    FormField,
    FormFieldWrapper,
    Input,
    Select,
    TranslocoPipe,
  ],
  selector: 'bx-account-details',
  templateUrl: './account-details.html',
  styleUrl: './account-details.scss',
})
export class AccountDetails {
  private readonly editor = inject(STAFF_PROFILE, { optional: true });
  protected readonly staff = this.editor?.session ?? null;
  private readonly website = this.staff ? null : inject(AccountState);
  protected readonly account = this.staff ?? inject(AccountState);
  protected readonly generation = (): number => this.account.generation();
  protected readonly original = signal(this.account.me());
  protected readonly pending = signal(this.original()?.emailChangePending === true);
  protected readonly invalidated = signal(false);
  protected readonly step = signal<'email' | 'language' | 'password' | null>(null);
  protected readonly lastSaved = signal<string | undefined>(undefined);
  protected readonly revision = signal(0);
  private readonly email = viewChild(EmailChangeForm);
  private readonly password = viewChild(AccountPassword);
  private values(me: AdminMe | null): Values {
    return {
      displayName: me?.displayName ?? '',
      locale: this.staff && !me?.localeChosen ? 'website' : (me?.locale ?? 'en'),
    };
  }
  protected readonly draft = signal(this.values(this.original()));
  protected readonly fields = form(this.draft, path => {
    validate(path.displayName, ({ value }) =>
      [...value().trim()].length > NAME_MAX ? maxLengthError(NAME_MAX) : undefined,
    );
    required(path.locale);
  });
  protected readonly languages = computed(() => [
    ...(this.staff
      ? [{ value: 'website', label: this.texts.translate('admin.profile.languageWebsite') }]
      : []),
    // The admin speaks every known language; a customer reads the website, which offers its own.
    ...(this.staff ? KNOWN_LOCALES : SUPPORTED_LOCALES).map(value => ({
      value,
      label: LANGUAGE_NAMES[value],
    })),
  ]);
  protected readonly language = computed(() => LANGUAGE_NAMES[this.original()?.locale ?? 'en']);
  protected readonly following = computed(() => this.values(this.original()).locale === 'website');
  protected readonly nameDirty = computed(() => this.typed('displayName'));
  protected readonly languageDirty = computed(() => this.typed('locale'));
  protected readonly locked = computed(
    () => this.busy() || !!this.email()?.busy() || !!this.password()?.busy(),
  );
  protected readonly sections = computed(() => [
    {
      id: 'profile',
      title: this.texts.translate('account.area.nav.profile'),
      changes: Number(this.nameDirty() || this.email()?.dirty() === true),
    },
    {
      id: 'language',
      title: this.texts.translate('account.area.details.language'),
      changes: Number(this.languageDirty()),
    },
    {
      id: 'password',
      title: this.texts.translate('account.area.password.title'),
      changes: Number(this.password()?.dirty() === true),
    },
    { id: 'security', title: this.texts.translate('account.area.nav.security'), changes: 0 },
  ]);
  protected readonly busy = signal(false);
  protected readonly failure = signal<'idle' | 'conflict' | 'failed'>('idle');
  protected readonly leaving = signal(false);
  private readonly api = inject(MeApi);
  private readonly queue = inject(OwnAccountQueue);
  private readonly sessions = this.staff ? inject(AuthApi) : inject(SessionApi);
  private readonly router = inject(Router);
  private readonly errors = inject(ErrorHandler);
  private readonly stale = inject(StaleBuild);
  private readonly texts = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly destroy = inject(DestroyRef);
  private decide: ((leave: boolean) => void) | null = null;
  protected readonly dirty = computed(
    () =>
      this.nameDirty() ||
      this.languageDirty() ||
      !!this.email()?.dirty() ||
      !!this.password()?.dirty(),
  );
  protected readonly beforeEnd = (): boolean | Promise<boolean> => this.canLeave();

  constructor() {
    effect(() => {
      const me = this.account.me();
      untracked(() => this.follow(me));
    });
    this.destroy.onDestroy(() => {
      this.decide?.(true);
    });
    this.destroy.onDestroy(
      inject(ProfileEditing).register(() => this.dirty() && !this.locked(), this.beforeEnd),
    );
    afterNextRender(() => {
      const fragment = this.router.parseUrl(this.router.url).fragment;
      if (fragment === 'email' || fragment === 'password') {
        setTimeout(() => {
          if (!this.destroy.destroyed) this.host.querySelector('#' + fragment)?.scrollIntoView?.();
        });
      }
      if (this.router.lastSuccessfulNavigation()?.extras.info === 'saved-profile-language')
        this.focus('.change-language button');
    });
  }

  public canLeave(): boolean | Promise<boolean> {
    if (!this.account.me()) return true;
    if (this.locked() || this.leaving()) return false;
    if (!this.dirty()) return true;
    this.leaving.set(true);
    return new Promise(resolve => {
      this.decide = resolve;
    });
  }

  /** Whether this field of the form differs from the account it was filled from. */
  private typed(field: Field): boolean {
    return entered(this.draft(), field) !== this.values(this.original())[field];
  }

  /**
   * The session got a newer account, for example a language from the menu of the header (issue 3014). What is typed
   * stays, the rest follows, and the next save builds on this account. A field that got another value on both sides is
   * a real conflict, whichever field it is: then the save keeps the version it began with, and the server refuses it.
   */
  private follow(me: AdminMe | null): void {
    const before = this.original();
    if (!me || !before || me === before || me.id !== before.id || this.failure() === 'conflict')
      return;
    const [draft, was, is] = [this.draft(), this.values(before), this.values(me)];
    const typed = FIELDS.filter(field => this.typed(field));
    if (typed.some(field => is[field] !== was[field] && is[field] !== entered(draft, field)))
      return;
    this.original.set(me);
    this.pending.set(!!me.emailChangePending);
    this.draft.set({ ...is, ...Object.fromEntries(typed.map(field => [field, draft[field]])) });
  }

  protected answer(leave: boolean): void {
    if (leave) this.reset();
    this.decide?.(leave);
    this.decide = null;
    this.leaving.set(false);
  }

  protected unload(event: BeforeUnloadEvent): void {
    if (this.dirty()) event.preventDefault();
  }

  protected can(permission: string): boolean {
    return this.account.me()?.permissions.includes(permission) === true;
  }

  protected async open(subject: 'email' | 'password' | 'language' | null): Promise<void> {
    if (this.step() === subject || this.locked() || (subject === 'language' && this.dirty()))
      return;
    if (!(await this.canLeave()) || this.destroy.destroyed) return;
    this.reset();
    this.step.set(subject);
    this.focus(
      subject === null
        ? 'input[name=name]'
        : subject === 'language'
          ? 'select'
          : subject === 'email'
            ? 'input[type=email]'
            : 'input[type=password]',
    );
  }

  private focus(selector: string): void {
    setTimeout(() => {
      if (!this.destroy.destroyed) this.host.querySelector<HTMLElement>(selector)?.focus();
    });
  }

  private reset(): void {
    // The newest account known: after a conflict the form still held the one it began with.
    const me = this.account.me();
    if (me && me.id === this.original()?.id && me !== this.original()) {
      this.original.set(me);
      this.pending.set(!!me.emailChangePending);
    }
    this.fields().reset(this.values(this.original()));
    this.failure.set('idle');
    this.editor?.recovery.clear();
    this.step.set(null);
  }

  protected cancel(): void {
    const step = this.step();
    this.reset();
    this.focus(step ? '.change-' + step + ' button' : 'input[name=name]');
  }

  protected requested(): void {
    this.pending.set(true);
    this.invalidated.set(false);
    this.step.set(null);
    this.focus('.pending');
  }

  protected async changedPassword(): Promise<void> {
    this.invalidated.set(this.pending());
    this.pending.set(false);
    this.revision.update(value => value + 1);
    await this.reload();
  }

  protected expired(signedOut = false): void {
    if (this.website) this.website.forget(true, signedOut ? 'signedOut' : 'ended');
    else {
      this.staff?.clear();
      void this.router.navigate(['/login'], {
        queryParams: { notice: signedOut ? 'signedOut' : 'ended' },
      });
    }
  }

  protected shortcut(event: KeyboardEvent): void {
    if (!this.staff || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return;
    event.preventDefault();
    if (!this.leaving()) void this.save(event);
  }

  protected error(): string | undefined {
    const state = this.fields.displayName();
    return state.touched() && state.errors().length > 0
      ? this.texts.translate('account.register.error.name')
      : undefined;
  }

  /** Reads the account again, which replaces the form: unsaved input is asked about first. */
  protected async reload(): Promise<void> {
    if (this.busy() || (this.dirty() && !(await this.canLeave())) || this.destroy.destroyed) return;
    const generation = this.generation();
    this.busy.set(true);
    await this.queue.run(() => this.readAgain(generation));
  }

  private async readAgain(generation: number): Promise<void> {
    try {
      if (this.destroy.destroyed || generation !== this.generation()) return;
      const me = await firstValueFrom(this.sessions.me());
      if (this.destroy.destroyed || generation !== this.generation()) return;
      if (me.id !== this.original()?.id) {
        this.expired();
        return;
      }
      await this.account.update(me);
      if (this.destroy.destroyed || generation !== this.generation()) return;
      this.original.set(me);
      this.pending.set(!!me.emailChangePending);
      this.cancel();
    } catch (error: unknown) {
      if (this.destroy.destroyed || generation !== this.generation()) return;
      if (toApiError(error).status === 401) this.expired();
      else {
        if (this.step() === 'password') this.cancel();
        this.failure.set('conflict');
        focusResult(this.host, this.destroy, '.outcome [role]');
      }
    } finally {
      this.busy.set(false);
    }
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (
      this.locked() ||
      !this.can('me.update') ||
      this.failure() === 'conflict' ||
      (!this.nameDirty() && !this.languageDirty())
    )
      return;
    this.editor?.recovery.clear();
    this.failure.set('idle');
    await submit(this.fields, {
      action: () => {
        // Shown at once, also while another change of the account is still on its way.
        this.busy.set(true);
        const generation = this.generation();
        return this.queue.run(() => this.send(generation));
      },
      onInvalid: () => focusResult(this.host, this.destroy, '[aria-invalid="true"]'),
    });
  }

  /** The turn of the form: what came in while it waited counts first, then the version and the change are read. */
  private async send(
    generation: number,
  ): Promise<ValidationError.WithOptionalFieldTree[] | undefined> {
    if (this.destroy.destroyed || generation !== this.generation()) {
      this.busy.set(false);
      return undefined;
    }
    this.follow(this.account.me());
    if (!this.nameDirty() && !this.languageDirty()) {
      // The account has got this very value meanwhile.
      this.busy.set(false);
      this.cancel();
      return undefined;
    }
    let navigateTo: string | null = null;
    let savedKey = '';
    try {
      const language = this.languageDirty();
      const { displayName, locale } = this.draft();
      const request = this.api.update({
        version: this.original()?.version,
        ...(language
          ? locale === 'website'
            ? { localeChosen: false }
            : { locale, localeChosen: true }
          : { displayName: displayName.trim() || null }),
      });
      const me = await firstValueFrom(
        this.editor
          ? this.editor.mutate(request, {
              failure: this.editor.recovery,
              retry: () => this.save(new Event('submit')),
              reload: () => this.reload(),
              current: () => !this.destroy.destroyed && generation === this.generation(),
            })
          : request,
      );
      if (this.destroy.destroyed || generation !== this.generation()) return;
      await this.account.update(me);
      if (this.destroy.destroyed || generation !== this.generation()) return;
      this.original.set(me);
      this.pending.set(!!me.emailChangePending);
      if (this.staff) {
        this.lastSaved.set(
          new Intl.DateTimeFormat(this.texts.getActiveLang(), {
            hour: '2-digit',
            minute: '2-digit',
          }).format(new Date()),
        );
      }
      this.cancel();
      this.busy.set(false);
      savedKey =
        'account.area.' +
        (language ? 'languageSaved' : me.displayName ? 'nameSaved' : 'nameRemoved');
      if (language && !this.staff && this.texts.getActiveLang() !== me.locale) {
        this.texts.setActiveLang(me.locale);
        navigateTo = '/' + me.locale + '/' + pageSegments('account/profile', me.locale).join('/');
      }
    } catch (error: unknown) {
      if (this.destroy.destroyed || generation !== this.account.generation()) return;
      const failure = toApiError(error);
      if (this.editor?.recovery.told() || isOriginRefused(failure)) return undefined;
      if (failure.status === 401) this.expired();
      this.failure.set(failure.status === 409 ? 'conflict' : 'failed');
      focusResult(
        this.host,
        this.destroy,
        failure.violations.length > 0 ? '[aria-invalid="true"]' : '.outcome [role]',
      );
      return failure.violations.flatMap(violation =>
        violation.field === 'displayName' || violation.field === 'locale'
          ? [{ kind: 'server', message: violation.code, fieldTree: this.fields[violation.field] }]
          : [],
      );
    } finally {
      this.busy.set(false);
    }

    let navigated = false;
    if (navigateTo !== null) {
      try {
        navigated = await this.router.navigateByUrl(navigateTo, {
          info: 'saved-profile-language',
        });
      } catch (error: unknown) {
        if (isMissingChunk(error)) {
          if (await this.stale.leaving()) return undefined;
        } else {
          this.errors.handleError(error);
        }
      }
    }
    if ((navigated || !this.destroy.destroyed) && savedKey !== '') {
      this.toasts.show(this.texts.translate(savedKey), { kind: 'success', snackbar: true });
    }
    return undefined;
  }
}
