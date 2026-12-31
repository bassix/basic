import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { type ApiError, FORM_CHALLENGE, type FormToken, toApiError } from '@basic/api';
import {
  COMMENT_LIMITS,
  CommentsApi,
  type GuestCommentRequest,
} from '@basic/contexts/comments/api';
import { firstValueFrom, timer } from 'rxjs';

export type CommentField = 'name' | 'email' | 'message';
export type CommentErrors = Partial<Record<CommentField, string>>;
export interface CommentValues {
  name: string;
  email: string;
  message: string;
  hp: string;
}

/** R-95-11: account for timestamp rounding while preserving the original issuance on refresh. */
const MIN_TIME_MS = 3200;
const RETRY_AFTER_FALLBACK_S = 60;

/** One in-memory draft survives moving the form into a reply. Never provided at root or serialized. */
@Injectable()
export class CommentDraft {
  public readonly values = signal<CommentValues>({ name: '', email: '', message: '', hp: '' });
  public readonly errors = signal<CommentErrors>({});
  public readonly outcome = signal<
    'idle' | 'sending' | 'done' | 'failed' | 'session' | 'closed' | 'off'
  >('idle');
  public readonly retryAfter = signal<number | null>(null);
  private readonly api = inject(CommentsApi);
  private readonly challenge = inject(FORM_CHALLENGE);
  private readonly destroy = inject(DestroyRef);
  private token: FormToken | null = null;
  private tokenRequest: Promise<FormToken> | null = null;
  private arrivedAt = 0;
  private generation = 0;

  public start(): void {
    if (this.token !== null || this.tokenRequest !== null) return;
    void this.refresh().catch(() => undefined);
  }

  public update(field: keyof CommentValues, value: string): void {
    this.values.update(values => ({ ...values, [field]: value }));
  }

  public reset(): void {
    this.generation += 1;
    this.values.set({ name: '', email: '', message: '', hp: '' });
    this.errors.set({});
    this.retryAfter.set(null);
    this.outcome.set('idle');
  }

  public async send(
    context: Pick<GuestCommentRequest, 'post' | 'locale' | 'parent'>,
    customer?: { readonly name: string | null },
  ): Promise<void> {
    if (['sending', 'done', 'closed'].includes(this.outcome())) return;
    const values = { ...this.values(), name: customer?.name ?? this.values().name };
    const errors = this.validate(values, customer);
    this.errors.set(errors);
    this.retryAfter.set(null);
    if (Object.keys(errors).length > 0) return;
    const generation = this.generation;
    this.outcome.set('sending');
    try {
      let token = this.token ?? (await this.refresh());
      let error = await this.post(
        { ...context, ...values, ...token },
        generation,
        customer !== undefined,
      );
      if (error?.code === 'token_expired') {
        token = await this.refresh(token);
        error = await this.post(
          { ...context, ...values, ...token },
          generation,
          customer !== undefined,
        );
      }
      if (this.destroy.destroyed || generation !== this.generation) return;
      if (error === null) {
        this.reset();
        this.outcome.set('done');
      } else {
        this.refused(error);
      }
    } catch {
      if (!this.destroy.destroyed && generation === this.generation) this.outcome.set('failed');
    }
  }

  private validate(
    values: CommentValues,
    customer?: { readonly name: string | null },
  ): CommentErrors {
    const errors: CommentErrors = {};
    for (const field of ['name', 'email', 'message'] as const) {
      const accountIdentity =
        customer !== undefined &&
        (field === 'email' || (field === 'name' && customer.name !== null));
      if (accountIdentity) continue;
      const length = [...values[field].trim().normalize('NFC')].length;
      if (length === 0) errors[field] = 'required';
      else if (length > COMMENT_LIMITS[field].max) errors[field] = 'too_long';
      else if (field === 'message' && length < COMMENT_LIMITS.message.min)
        errors[field] = 'too_short';
      else if (field === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email))
        errors.email = 'email';
    }
    return errors;
  }

  private refresh(previous?: FormToken): Promise<FormToken> {
    this.tokenRequest ??= this.fetchToken(previous).finally(() => {
      this.tokenRequest = null;
    });
    return this.tokenRequest;
  }

  private async fetchToken(previous?: FormToken): Promise<FormToken> {
    const token = await firstValueFrom(
      this.api.token(previous).pipe(takeUntilDestroyed(this.destroy)),
    );
    if (this.token?.ts0 !== token.ts0) this.arrivedAt = performance.now();
    this.token = token;
    return token;
  }

  private async post(
    request: GuestCommentRequest,
    generation: number,
    customer: boolean,
  ): Promise<ApiError | null> {
    const remaining = MIN_TIME_MS - (performance.now() - this.arrivedAt);
    if (remaining > 0) {
      await firstValueFrom(timer(remaining).pipe(takeUntilDestroyed(this.destroy)));
    }
    if (this.destroy.destroyed || generation !== this.generation)
      throw new Error('Comment form was left.');
    try {
      const { ts0, ts, nonce, sig } = request;
      const proof = await this.challenge.solve('comment', { ts0, ts, nonce, sig });
      if (this.destroy.destroyed || generation !== this.generation)
        throw new Error('Comment form was left.');
      const payload = proof === undefined ? request : { ...request, challenge: proof };
      const { email: _email, ...withoutEmail } = payload;
      const receipt = customer ? this.api.sendCustomer(withoutEmail) : this.api.send(payload);
      await firstValueFrom(receipt.pipe(takeUntilDestroyed(this.destroy)));
      return null;
    } catch (error: unknown) {
      return toApiError(error);
    }
  }

  private refused(error: ApiError): void {
    this.outcome.set('idle');
    if (error.status === 429) this.retryAfter.set(error.retryAfter ?? RETRY_AFTER_FALLBACK_S);
    else if (error.status === 401) this.outcome.set('session');
    else if (error.status === 404) this.outcome.set('off');
    else if (error.status === 403) this.outcome.set('closed');
    else if (error.status === 422 && error.violations.length > 0) {
      const errors: CommentErrors = {};
      for (const { field, code } of error.violations) {
        if (field === 'name' || field === 'email' || field === 'message') errors[field] = code;
      }
      this.errors.set(errors);
      if (Object.keys(errors).length === 0) this.outcome.set('failed');
    } else this.outcome.set('failed');
  }
}
