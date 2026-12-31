import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ApiError, FORM_CHALLENGE, type FormToken } from '@basic/api';
import { CommentsApi, type CommentReceipt } from '@basic/contexts/comments/api';
import { of, Subject, throwError, type Observable } from 'rxjs';

import { CommentDraft } from './comment-draft';

const TOKEN: FormToken = { ts0: 123, ts: 123, nonce: 'nonce', sig: 'sig' };
const VALUES = {
  name: 'Private reader',
  email: 'private@example.invalid',
  message: 'A private draft +49 30 12345678 at Private Street 42.',
  hp: '',
};
const CONTEXT = { post: 'post', locale: 'en' as const, parent: 'thread' };

describe('CommentDraft', () => {
  const api = { token: jest.fn(), send: jest.fn(), sendCustomer: jest.fn() };
  const challenge = { solve: jest.fn() };
  let draft: CommentDraft;

  beforeEach(() => {
    jest.useFakeTimers();
    api.token.mockReset().mockReturnValue(of(TOKEN));
    api.send.mockReset().mockReturnValue(of({ status: 'accepted' }));
    api.sendCustomer.mockReset().mockReturnValue(of({ status: 'accepted' }));
    challenge.solve.mockReset().mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        CommentDraft,
        { provide: CommentsApi, useValue: api },
        { provide: FORM_CHALLENGE, useValue: challenge },
      ],
    });
    draft = TestBed.inject(CommentDraft);
    draft.values.set(VALUES);
  });
  afterEach(() => jest.useRealTimers());

  it.each([false, true])(
    'collects and submits a verified proof for customer=%s',
    async customer => {
      challenge.solve.mockResolvedValue('verified-proof');
      const verify = (payload: { challenge?: string }): Observable<CommentReceipt> => {
        if (payload.challenge !== 'verified-proof') throw new Error('Invalid challenge');
        return of({ status: 'accepted' });
      };
      api.send.mockImplementation(verify);
      api.sendCustomer.mockImplementation(verify);
      const result = draft.send(CONTEXT, customer ? { name: 'Account name' } : undefined);
      await jest.advanceTimersByTimeAsync(3200);
      await result;
      expect(challenge.solve).toHaveBeenCalledWith('comment', TOKEN);
      expect(customer ? api.sendCustomer : api.send).toHaveBeenCalledWith(
        expect.objectContaining({ challenge: 'verified-proof' }),
      );
      expect(draft.outcome()).toBe('done');
    },
  );

  it('collects a fresh proof after token refresh and abandons a proof resolved after leaving', async () => {
    challenge.solve.mockResolvedValueOnce('first-proof').mockResolvedValueOnce('second-proof');
    api.send.mockReturnValueOnce(throwError(() => new ApiError(422, { code: 'token_expired' })));
    api.token.mockReturnValueOnce(of(TOKEN)).mockReturnValue(of({ ...TOKEN, ts: 456 }));
    const result = draft.send(CONTEXT);
    await jest.advanceTimersByTimeAsync(3200);
    await result;
    expect(challenge.solve).toHaveBeenNthCalledWith(2, 'comment', { ...TOKEN, ts: 456 });
    expect(api.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ challenge: 'second-proof', ts: 456 }),
    );
    draft.reset();
    draft.values.set(VALUES);
    let resolveProof: (proof: string) => void = () => undefined;
    challenge.solve.mockImplementation(
      () =>
        new Promise<string>(resolve => {
          resolveProof = resolve;
        }),
    );
    const abandoned = draft.send(CONTEXT);
    await jest.advanceTimersByTimeAsync(0);
    draft.reset();
    resolveProof('late-proof');
    await abandoned;
    expect(api.send).toHaveBeenCalledTimes(2);
  });

  it.each(['Account name', '李'.repeat(100), null])(
    'sends a customer draft without an e-mail, using name %s',
    async name => {
      draft.values.set({ ...VALUES, email: '' });
      const result = draft.send(CONTEXT, { name });
      await jest.advanceTimersByTimeAsync(3200);
      await result;
      expect(api.send).not.toHaveBeenCalled();
      expect(api.sendCustomer).toHaveBeenCalledWith({
        ...CONTEXT,
        ...TOKEN,
        name: name ?? VALUES.name,
        message: VALUES.message,
        hp: '',
      });
      expect(draft.outcome()).toBe('done');
    },
  );

  it('keeps customer text after a session ends so the same draft can be sent as a guest', async () => {
    api.sendCustomer.mockReturnValue(throwError(() => new ApiError(401)));
    const result = draft.send(CONTEXT, { name: 'Account name' });
    await jest.advanceTimersByTimeAsync(3200);
    await result;
    expect(draft.outcome()).toBe('session');
    expect(draft.values()).toEqual(VALUES);
    await draft.send(CONTEXT);
    expect(api.send).toHaveBeenCalledWith({ ...VALUES, ...CONTEXT, ...TOKEN });
    expect(draft.outcome()).toBe('done');
  });

  it('holds a new token for the minimum time, prevents a double send and clears the draft only on acceptance', async () => {
    draft.start();
    const result = draft.send(CONTEXT);
    await jest.advanceTimersByTimeAsync(0);
    expect(api.send).not.toHaveBeenCalled();
    await draft.send(CONTEXT);
    await jest.advanceTimersByTimeAsync(3200);
    await result;
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.token).toHaveBeenCalledTimes(1);
    expect(api.send).toHaveBeenCalledWith({ ...VALUES, ...CONTEXT, ...TOKEN });
    expect(draft.outcome()).toBe('done');
    expect(draft.values()).toEqual({ name: '', email: '', message: '', hp: '' });
  });

  it('does not replace a new post draft with a late receipt for the previous post', async () => {
    const receipt = new Subject<{ status: 'accepted' }>();
    api.send.mockReturnValue(receipt);
    const result = draft.send(CONTEXT);
    await jest.advanceTimersByTimeAsync(3200);
    expect(api.send).toHaveBeenCalledTimes(1);
    draft.reset();
    draft.update('message', 'New post draft');
    receipt.next({ status: 'accepted' });
    receipt.complete();
    await result;
    expect(draft.outcome()).toBe('idle');
    expect(draft.values().message).toBe('New post draft');
  });

  it('refreshes an expired token once with the same original issuance and does not retry another expiry', async () => {
    api.send.mockReturnValue(throwError(() => new ApiError(422, { code: 'token_expired' })));
    api.token.mockReturnValueOnce(of(TOKEN)).mockReturnValue(of({ ...TOKEN, ts: 456 }));
    const result = draft.send(CONTEXT);
    await jest.advanceTimersByTimeAsync(3200);
    await result;
    expect(api.token).toHaveBeenLastCalledWith(TOKEN);
    expect(api.send).toHaveBeenCalledTimes(2);
    expect(draft.values()).toEqual(VALUES);
    expect(draft.outcome()).toBe('failed');
  });

  it.each([
    new ApiError(429, { retryAfter: 120 }),
    new ApiError(401),
    new ApiError(403),
    new ApiError(503),
    new ApiError(422, { violations: [{ field: 'message', code: 'too_short' }] }),
  ])('keeps every private field after refusal %p', async error => {
    api.send.mockReturnValue(throwError(() => error));
    const result = draft.send(CONTEXT);
    await jest.advanceTimersByTimeAsync(3200);
    await result;
    expect(draft.values()).toEqual(VALUES);
    expect(draft.retryAfter()).toBe(error.status === 429 ? 120 : null);
    if (error.status === 422) expect(draft.errors()).toEqual({ message: 'too_short' });
    if (error.status === 401) expect(draft.outcome()).toBe('session');
  });

  it('refuses invalid fields locally and abandons a pending send when the section is destroyed', async () => {
    draft.values.set({ name: '', email: 'bad', message: 'x', hp: '' });
    await draft.send(CONTEXT);
    expect(draft.errors()).toEqual({ name: 'required', email: 'email', message: 'too_short' });
    expect(api.token).not.toHaveBeenCalled();
    draft.values.set(VALUES);
    const result = draft.send(CONTEXT);
    await jest.advanceTimersByTimeAsync(0);
    TestBed.resetTestingModule();
    await jest.advanceTimersByTimeAsync(3200);
    await result;
    expect(api.send).not.toHaveBeenCalled();
  });
});
