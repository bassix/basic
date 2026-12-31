import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ModuleState, OutboxApi } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { commentsNavCount } from '@basic/contexts/comments';
import { AdminCommentsApi } from '@basic/contexts/comments/api';
import {
  type ContactRequestPage,
  ContactRequestsApi,
  contactNavCount,
} from '@basic/contexts/contact';
import { emailNavCount } from '@basic/contexts/email';
import { firstValueFrom, NEVER, of, Subject, throwError } from 'rxjs';

import { AdminNavBadges } from './admin-nav-badges';

it('counts pending comments only with module and read access and drops an answer after access is removed', async () => {
  const pending = new Subject<{ counts: { pending: number } }>();
  const permitted = signal(true);
  const started = new Subject<void>();
  const requested = firstValueFrom(started);
  const list = jest.fn(() => {
    started.next();
    return pending;
  });
  TestBed.configureTestingModule({
    providers: [
      {
        provide: AdminSession,
        useValue: {
          me: () => ({ email: 'moderator@example.invalid' }),
          can: (action: string) => action === 'comments.read' && permitted(),
        },
      },
      contactNavCount,
      commentsNavCount,
      emailNavCount,
      { provide: ContactRequestsApi, useValue: { list: jest.fn() } },
      { provide: OutboxApi, useValue: { list: jest.fn() } },
      { provide: AdminCommentsApi, useValue: { list } },
    ],
  });
  const modules = TestBed.inject(ModuleState);
  const badges = TestBed.inject(AdminNavBadges);
  await badges.refresh(true);
  expect(list).not.toHaveBeenCalled();
  modules.adopt(['comments']);
  const loading = badges.refresh(true);
  await requested;
  expect(list).toHaveBeenCalledWith({ view: 'pending', pageSize: 1 });
  permitted.set(false);
  pending.next({ counts: { pending: 9 } });
  pending.complete();
  await loading;
  expect(badges.counts()).toEqual({});
});

it('does not request the contact badge while off, even when lookup permission remains', async () => {
  const list = jest.fn();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: AdminSession,
        useValue: {
          me: () => ({ email: 'admin@example.invalid' }),
          can: (action: string): boolean => action === 'contact.read',
        },
      },
      contactNavCount,
      commentsNavCount,
      emailNavCount,
      { provide: ContactRequestsApi, useValue: { list } },
      { provide: OutboxApi, useValue: { list } },
    ],
  });
  const badges = TestBed.inject(AdminNavBadges);
  await badges.refresh(true);
  expect(list).not.toHaveBeenCalled();
  expect(badges.counts()).toEqual({});
});

it('refreshes after a state change even when an older badge request is still running', async () => {
  const pending = new Subject<ContactRequestPage>();
  const page = (count: number): ContactRequestPage => ({
    items: [],
    total: count,
    page: 1,
    pages: 1,
    counts: { open: count, new: count, read: count - 1, done: 0, spam: 0, trash: 0 },
  });
  const list = jest
    .fn()
    .mockReturnValueOnce(pending)
    .mockReturnValue(of(page(2)));
  const outbox = jest.fn();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: AdminSession,
        useValue: {
          me: signal({ email: 'worker@example.invalid' }),
          can: (action: string): boolean => action === 'contact.read',
        },
      },
      contactNavCount,
      commentsNavCount,
      emailNavCount,
      { provide: ContactRequestsApi, useValue: { list } },
      { provide: OutboxApi, useValue: { list: outbox } },
    ],
  });
  TestBed.inject(ModuleState).adopt(['contact']);
  const badges = TestBed.inject(AdminNavBadges);
  const loading = badges.refresh();
  await badges.refresh(true);
  await badges.refresh(true);
  pending.next(page(3));
  pending.complete();
  await loading;
  expect(list).toHaveBeenCalledTimes(2);
  // the older answer (3) arrives last and is dropped: the newer request (2) wins
  expect(badges.counts()).toEqual({ contactNew: 2 });
  expect(list).toHaveBeenLastCalledWith({ status: 'open', limit: 1 });
  expect(outbox).not.toHaveBeenCalled();
  await badges.refresh();
  expect(list).toHaveBeenCalledTimes(2);
});

it('removes the number of a source whose refresh fails and keeps the number of the other', async () => {
  const page = (count: number): ContactRequestPage => ({
    items: [],
    total: count,
    page: 1,
    pages: 1,
    counts: { open: count, new: count, read: 0, done: 0, spam: 0, trash: 0 },
  });
  const contact = jest
    .fn()
    .mockReturnValueOnce(of(page(4)))
    .mockReturnValue(throwError(() => new Error('down')));
  const outbox = jest.fn().mockReturnValue(of({ total: 6 }));
  TestBed.configureTestingModule({
    providers: [
      {
        provide: AdminSession,
        useValue: {
          me: () => ({ email: 'admin@example.invalid' }),
          can: (action: string): boolean => ['contact.read', 'mail.outbox.read'].includes(action),
        },
      },
      contactNavCount,
      commentsNavCount,
      emailNavCount,
      { provide: ContactRequestsApi, useValue: { list: contact } },
      { provide: OutboxApi, useValue: { list: outbox } },
    ],
  });
  TestBed.inject(ModuleState).adopt(['contact']);
  const badges = TestBed.inject(AdminNavBadges);

  await badges.refresh(true);
  expect(badges.counts()).toEqual({ contactNew: 4, outboxFailed: 6 });
  await badges.refresh(true);
  expect(badges.counts()).toEqual({ outboxFailed: 6 });
});

it('shows another account nothing of the numbers of the one before while its own are loading', async () => {
  const account = signal<{ email: string }>({ email: 'first@example.invalid' });
  const contact = jest
    .fn()
    .mockReturnValueOnce(
      of({
        items: [],
        total: 4,
        page: 1,
        pages: 1,
        counts: { open: 4, new: 4, read: 0, done: 0, spam: 0, trash: 0 },
      }),
    )
    .mockReturnValue(NEVER);
  TestBed.configureTestingModule({
    providers: [
      {
        provide: AdminSession,
        useValue: { me: account, can: (action: string): boolean => action === 'contact.read' },
      },
      contactNavCount,
      commentsNavCount,
      emailNavCount,
      { provide: ContactRequestsApi, useValue: { list: contact } },
      { provide: OutboxApi, useValue: { list: jest.fn() } },
    ],
  });
  TestBed.inject(ModuleState).adopt(['contact']);
  const badges = TestBed.inject(AdminNavBadges);

  await badges.refresh(true);
  expect(badges.counts()).toEqual({ contactNew: 4 });

  account.set({ email: 'second@example.invalid' });
  void badges.refresh();
  expect(badges.counts()).toEqual({});
});
