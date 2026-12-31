import {
  afterNextRender,
  computed,
  DestroyRef,
  Injectable,
  Injector,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  type AdminMe,
  canEnterAdmin,
  customersActive,
  SessionApi,
  SiteApi,
  type StaffSession,
  toApiError,
} from '@basic/api';
import { ProfileEditing, SessionBroadcast } from '@basic/contexts/accounts/session';
import { catchError, firstValueFrom, of, timeout } from 'rxjs';

/** The longest the server waits for `/api/site`, as for the site colours: below the 5 s node health check. */
export const ACCOUNT_SITE_TIMEOUT_MS = 4000;

/**
 * What the two account entries of the header have in common (R-91-05, R-32-14). The setting comes from `/api/site`
 * through the transfer cache, so the server render already leaves a hidden entry out; only an explicit
 * `headerLink: false` hides it, a missing field or a failing or slow request keeps it. Who is signed in is asked by the
 * browser after the first render, never by the server: the HTML stays anonymous and can be cached. An `/api/session`
 * that fails counts as signed out, without a message.
 */
@Injectable({ providedIn: 'root' })
export class AccountState {
  /** Whether the header shows the entry at all. */
  private readonly site = toSignal(
    inject(SiteApi)
      .get()
      .pipe(
        timeout({ first: ACCOUNT_SITE_TIMEOUT_MS }),
        catchError(() => of(null)),
      ),
  );
  public readonly shown = computed(() => this.site()?.account?.headerLink !== false);
  public readonly customersActive = computed(() => customersActive(this.site()));
  public readonly customers = computed(() => this.customersActive() === true);

  /** The display name only; an unnamed signed-in person has no name. */
  public readonly name = computed(() => {
    const person = this.person();
    const name = person?.displayName?.trim() ?? '';

    return name === '' ? null : name;
  });

  private readonly account = signal<AdminMe | null>(null);
  public readonly me = this.account.asReadonly();
  public readonly failed = signal(false);
  public readonly endNotice = signal<'account' | 'ended' | 'signedOut'>('account');
  public readonly customer = computed(
    () => this.customers() && this.me()?.profiles.includes('ROLE_CUSTOMER') === true,
  );

  public update(account: AdminMe): void {
    this.account.set(account);
    this.person.set({ authenticated: true, displayName: account.displayName || null });
    this.adminAccess.set(canEnterAdmin(account));
    this.actions.set(account.permissions);
  }

  private readonly actions = signal<readonly string[]>([]);
  public readonly permissions = this.actions.asReadonly();
  public readonly signedIn = computed(() => this.person() !== null);
  private readonly sessionKnown = signal(false);
  private readonly accessKnown = signal(false);
  public readonly ready = computed(() => this.sessionKnown() && this.accessKnown());
  private readonly adminAccess = signal(false);
  public readonly mayEnterAdmin = this.adminAccess.asReadonly();
  private accessEpoch = 0;
  /** Permission refreshes must not invalidate the public session probe started after hydration. */
  private sessionEpoch = 0;
  private readonly broadcast = inject(SessionBroadcast);

  public generation(): number {
    return this.accessEpoch;
  }

  /** Takes a successful browser sign-in only while its session generation still exists. */
  public adopt(account: AdminMe, epoch: number): boolean {
    if (epoch !== this.accessEpoch) return false;
    this.accessEpoch += 1;
    this.sessionEpoch += 1;
    this.update(account);
    this.sessionKnown.set(true);
    this.accessKnown.set(true);
    this.broadcast.publish('identity-replaced');
    return true;
  }

  /** Called only after hydration. Late permission replies cannot restore a signed-out session. */
  public async loadAdminAccess(): Promise<void> {
    await this.readAdminAccess(++this.accessEpoch);
  }

  private async readAdminAccess(epoch: number, replaced = false): Promise<void> {
    // A late public session probe must not replace a newer permission read or clear its result.
    if (epoch !== this.accessEpoch) return;
    this.accessKnown.set(false);
    this.adminAccess.set(false);
    this.actions.set([]);
    this.failed.set(false);
    const account = await firstValueFrom(this.sessions.me()).catch((error: unknown) => {
      if (epoch === this.accessEpoch) {
        if (toApiError(error).status === 401) this.forget();
        else this.failed.set(true);
      }
      return null;
    });

    if (epoch === this.accessEpoch) {
      this.account.set(account);
      this.adminAccess.set(canEnterAdmin(account));
      this.actions.set(Array.isArray(account?.permissions) ? account.permissions : []);
      if (replaced && account)
        this.person.set({ authenticated: true, displayName: account.displayName || null });
      this.accessKnown.set(true);
    }
  }

  private readonly sessions = inject(SessionApi);
  private readonly person = signal<StaffSession | null>(null);

  constructor() {
    const destroy = inject(DestroyRef);
    const injector = inject(Injector);
    destroy.onDestroy(
      this.broadcast.listen(event => {
        const replace = event === 'identity-replaced' && this.signedIn();
        this.forget(false, 'signedOut');
        if (!replace) return;
        this.accessKnown.set(false);
        const epoch = this.accessEpoch;
        // Destroy the previous profile and its forms before accepting the next identity.
        afterNextRender(
          () => {
            if (epoch === this.accessEpoch) void this.readAdminAccess(epoch, true);
          },
          { injector },
        );
      }),
    );
    afterNextRender(() => {
      const sessionEpoch = this.sessionEpoch;
      const accessEpoch = this.accessEpoch;
      this.sessions
        .get()
        .pipe(catchError(() => of(null)))
        .subscribe(session => {
          if (sessionEpoch === this.sessionEpoch) {
            this.person.set(session?.authenticated === true ? session : null);
            this.sessionKnown.set(true);
            if (session?.authenticated === true) void this.readAdminAccess(accessEpoch);
            else this.accessKnown.set(true);
          }
        });
    });
  }

  public forget(broadcast = true, notice: 'account' | 'ended' | 'signedOut' = 'ended'): void {
    this.endNotice.set(notice === 'ended' && !this.signedIn() ? 'account' : notice);
    this.accessEpoch += 1;
    this.sessionEpoch += 1;
    this.adminAccess.set(false);
    this.person.set(null);
    this.account.set(null);
    this.sessionKnown.set(true);
    this.accessKnown.set(true);
    this.failed.set(false);
    this.actions.set([]);
    if (broadcast) this.broadcast.publish();
  }

  /**
   * Ends the session and forgets the person. A 401 means the server has no session any more; every other failure
   * rejects and keeps the person, because the session may still be valid (R-95-30).
   */
  private readonly editing = inject(ProfileEditing);

  public async signOut(): Promise<void> {
    if (!(await this.editing.canLeave())) return;
    try {
      await firstValueFrom(this.sessions.logout(), { defaultValue: undefined });
    } catch (error: unknown) {
      if (toApiError(error).status !== 401) {
        throw error;
      }
    }

    this.forget(true, 'signedOut');
  }
}
