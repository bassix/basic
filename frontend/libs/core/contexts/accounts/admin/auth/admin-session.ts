import {
  computed,
  DestroyRef,
  Injectable,
  Injector,
  inject,
  type Signal,
  signal,
} from '@angular/core';
import {
  type AdminMe,
  ApiError,
  AuthApi,
  type LoginRequest,
  MeApi,
  ModuleState,
  toApiError,
} from '@basic/api';
import { AdminLanguage } from '@basic/features/admin-language';
import { isKnownLocale, type Locale } from '@basic/i18n';
import { firstValueFrom } from 'rxjs';

import { adminMutation } from '../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { OwnAccountQueue } from '../../shared/own-account-queue';
import { SessionBroadcast } from '../../shared/session-broadcast';

/**
 * The signed-in staff member of the admin (R-32-32): `me` from `AuthApi` (the fake in development), and the actions
 * their profiles allow. The UI asks `can()` before it shows navigation, cards or actions; the server stays
 * authoritative. After sign-in and after a restored session the admin speaks the language the account fixed in the
 * profile, otherwise the website's (R-32-33).
 */
@Injectable({ providedIn: 'root' })
export class AdminSession {
  private readonly broadcast = inject(SessionBroadcast);

  constructor() {
    inject(DestroyRef).onDestroy(this.broadcast.listen(() => this.clear(false)));
  }

  private readonly api = inject(AuthApi);
  private readonly modules = inject(ModuleState);
  private readonly injector = inject(Injector);
  private readonly language = inject(AdminLanguage);
  private readonly queue = inject(OwnAccountQueue);
  private readonly account = signal<AdminMe | null>(null);
  /** Counts the sessions (every sign-in and every end of one); an answer for an older one is dropped. */
  private epoch = 0;
  /** In-memory sign-in boundary for protected inspection return state. */
  private readonly sessionGeneration = signal(0);
  public readonly generation = this.sessionGeneration.asReadonly();
  /** The session whose language save is running, and the language chosen last while it runs. */
  private savingFor: number | null = null;
  private wanted: Locale | null = null;

  /** The account, or `null` while it is not loaded or nobody is signed in. */
  public readonly me: Signal<AdminMe | null> = this.account.asReadonly();
  public readonly permissions: Signal<ReadonlySet<string>> = computed(
    () => new Set(this.account()?.permissions ?? []),
  );

  /** Whether the account may perform the action; no action means every signed-in person may. */
  public can(permission: string | undefined): boolean {
    return permission === undefined || this.permissions().has(permission);
  }

  /** Reads the account; a failure (401 without a session, backend unreachable) leaves nobody signed in. */
  public load(): Promise<AdminMe | null> {
    return this.queue.run(() => this.read());
  }

  private async read(): Promise<AdminMe | null> {
    const epoch = this.epoch;
    const me = await firstValueFrom(this.api.me()).catch(() => null);

    if (epoch !== this.epoch) return this.account();
    await this.adopt(me);

    return me;
  }

  /** Signs in; a refusal is the `ApiError` of `AuthApi.login` and leaves nobody signed in. */
  public async signIn(request: LoginRequest): Promise<AdminMe> {
    const epoch = ++this.epoch;
    this.sessionGeneration.update(value => value + 1);
    this.account.set(null);
    this.modules.adopt(null);
    const me = await firstValueFrom(adminMutation(this.api.login(request), 'outcome'));

    if (epoch !== this.epoch) throw new ApiError(401);
    this.broadcast.publish('identity-replaced');
    await this.adopt(me);

    return me;
  }

  /**
   * Ends the session on the server, then forgets it here. A 401 means the server has no session any more; every other
   * failure rejects and keeps the account, because the session may still be valid (R-95-30).
   */
  public async signOut(): Promise<void> {
    try {
      await firstValueFrom(adminMutation(this.api.logout(), 'outcome'), {
        defaultValue: undefined,
      });
    } catch (error: unknown) {
      if (toApiError(error).status !== 401) {
        throw error;
      }
    }

    this.clear();
  }

  /** Takes over the account the server answered after a change of the own profile; the admin follows its language. */
  public update(me: AdminMe): Promise<void> {
    return this.adopt(me);
  }

  /** Forgets the account in the browser (the server already ended the session, or sign-out does). */
  public clear(broadcast = true): void {
    this.epoch += 1;
    this.sessionGeneration.update(value => value + 1);
    this.account.set(null);
    this.modules.adopt(null);
    if (broadcast) this.broadcast.publish();
  }

  /**
   * Saves a language chosen in the header to the account, because the account's language decides at every start
   * (R-32-33). The saves run one after the other and the latest choice wins: an answer that a newer choice has
   * overtaken is not adopted, so it cannot switch the page back. An answer for a session that has ended since
   * (sign-out, another sign-in) is dropped, so it can never restore the account. Resolves false only when the latest
   * choice could not be saved; the choice then stays for the page and in the browser.
   */
  public async saveLanguage(locale: Locale): Promise<boolean> {
    this.wanted = locale;

    const epoch = this.epoch;

    if (this.account() === null || this.savingFor === epoch) {
      return true;
    }

    this.savingFor = epoch;
    return this.queue.run(() => this.saveWanted(epoch));
  }

  /** The turn of the header: every language chosen up to its end, and the account of the last answer. */
  private async saveWanted(epoch: number): Promise<boolean> {
    let confirmed = this.account()?.locale;
    let answered: AdminMe | null = null;
    let saved = true;

    try {
      while (epoch === this.epoch) {
        const next = this.wanted;

        if (next === null) {
          // nothing newer is waiting: the account the server answered last becomes the session's account
          if (answered === null) {
            break;
          }

          const me = answered;

          answered = null;
          await this.adopt(me);

          continue;
        }

        this.wanted = null;

        if (next === confirmed) {
          continue;
        }

        try {
          const me = await firstValueFrom(
            adminMutation(this.injector.get(MeApi).update({ locale: next }), 'outcome'),
          );

          confirmed = me.locale;
          answered = me;
          saved = true;
        } catch {
          // the server keeps what it answered before: the account says so, the page keeps the language chosen
          if (answered !== null && epoch === this.epoch) {
            this.modules.adopt(answered.modules);
            this.account.set(answered);
          }

          answered = null;
          saved = this.wanted !== null;
        }
      }

      return epoch !== this.epoch || saved;
    } finally {
      if (this.savingFor === epoch) {
        this.savingFor = null;
      }
    }
  }

  private async adopt(me: AdminMe | null): Promise<void> {
    this.modules.adopt(me?.modules);
    this.account.set(me);

    if (me !== null && isKnownLocale(me.locale)) {
      await this.language.followAccount(me.locale, me.localeChosen === true).catch(() => undefined);
    }
  }
}
