import { type Signal, signal } from '@angular/core';
import { type AuthApi, type AuthForm, type FormToken, toApiError } from '@basic/api';
import { firstValueFrom } from 'rxjs';

/** A token whose `ts` is older than this is refreshed before sending (it expires after 2 hours, R-95-11). */
const REFRESH_AFTER_S = 3600;

/**
 * The signed form token of one anonymous auth form (R-95-10/11): fetched when the page opens, refreshed before a
 * send when older than an hour, and fetched anew once when the server answers `token_expired`.
 */
export class AuthFormToken {
  private readonly token = signal<FormToken | null>(null);

  /** The token the page holds, or null before the first answer. */
  public readonly current: Signal<FormToken | null> = this.token.asReadonly();

  constructor(
    private readonly api: AuthApi,
    private readonly form: AuthForm,
  ) {}

  /** Fetches the first token; a failure stays silent, the send fetches again. */
  public load(): void {
    void this.refresh(undefined).catch(() => undefined);
  }

  /** Runs `request` with a current token, and once more with a fresh one after `token_expired`. */
  public async send<T>(request: (token: FormToken) => Promise<T>): Promise<T> {
    const token = await this.fresh();

    try {
      return await request(token);
    } catch (error: unknown) {
      if (toApiError(error).code !== 'token_expired') {
        throw error;
      }

      return request(await this.refresh(token));
    }
  }

  private async fresh(): Promise<FormToken> {
    const token = this.token();

    if (token === null) {
      return this.refresh(undefined);
    }

    return Math.floor(Date.now() / 1000) - token.ts > REFRESH_AFTER_S ? this.refresh(token) : token;
  }

  private async refresh(previous: FormToken | undefined): Promise<FormToken> {
    const token = await firstValueFrom(this.api.formToken(this.form, previous));

    this.token.set(token);

    return token;
  }
}
