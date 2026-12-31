import { Location } from '@angular/common';
import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  type AdminMe,
  ApiError,
  AuthApi,
  INVITATION_LIFETIME_MS,
  type StaffAccount,
  type StaffAccountPage,
  UsersAdminApi,
} from '@basic/api';
import { FAKE_ADMIN, FAKE_API_OPTIONS, FakeUsersAdminApi } from '@basic/api/fake';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { confirmLeave } from '@basic/features/admin-layout';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { firstValueFrom, type Observable, of, Subject, switchMap, throwError } from 'rxjs';

import { answered, holdClock } from '../../../../testing/clock';
import { polyfillDialog } from '../../../../testing/dialog';
import {
  activeFilters,
  fieldLocks,
  find,
  frame,
  plainText,
  removeFilter,
  tabTo,
} from '../../../../testing/dom';

import { AdminUsers } from './users';
import { accountState, deliveryStuck, expiryNotice } from './users-data';

@Component({ template: '' })
class Elsewhere {}

let fixture: ComponentFixture<unknown>;

async function update(): Promise<void> {
  for (let round = 0; round < 4; round++) {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(resolve => setTimeout(resolve));
  }
  await frame();
  fixture.detectChanges();
}

/** Renders while a question holds a navigation, when the page cannot become stable. */
async function rounds(): Promise<void> {
  for (let round = 0; round < 3; round++) {
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
  }
}

async function open(account: AdminMe = FAKE_ADMIN, url = '/users'): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'users', component: AdminUsers, canDeactivate: [confirmLeave] },
        { path: 'elsewhere', component: Elsewhere },
      ]),
      { provide: AuthApi, useValue: { me: () => of(account) } },
      { provide: UsersAdminApi, useClass: FakeUsersAdminApi },
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminSession).load();
  await TestBed.inject(AdminLanguage).choose('en');
  const harness = await RouterTestingHarness.create();

  fixture = harness.fixture;
  await harness.navigateByUrl(url);
  await update();

  return fixture.nativeElement as HTMLElement;
}

const text = (element: Element | null): string =>
  element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const card = (root: ParentNode, name: string): HTMLElement => {
  const found = Array.from(root.querySelectorAll<HTMLElement>('bx-card')).find(
    item => text(item.querySelector('[role="heading"]')) === name,
  );

  if (found === undefined) {
    throw new Error(`no card ${name}`);
  }

  return found;
};
const badge = (root: ParentNode, name: string): string =>
  text(card(root, name).querySelector('bx-badge'));
const fact = (root: ParentNode, name: string, label: string): string => {
  const row = Array.from(card(root, name).querySelectorAll('.fact')).find(
    item => text(item.querySelector('dt')) === label,
  );

  return text(row?.querySelector('dd') ?? null);
};
const dialog = (root: ParentNode): HTMLElement => find(root, 'dialog[open]');
const press = async (root: ParentNode, label: string): Promise<void> => {
  const found = Array.from(root.querySelectorAll<HTMLButtonElement>('bx-button button')).find(
    item => text(item.querySelector('.text')) === label,
  );

  if (found === undefined) {
    throw new Error(`no button ${label}`);
  }

  found.click();
  await update();
};
/** Goes to another page and answers the question about the open dialog; `update()` waits for the navigation. */
const leave = async (root: ParentNode, answer: string): Promise<boolean> => {
  const leaving = TestBed.inject(Router).navigateByUrl('/elsewhere');
  await rounds();
  const question = Array.from(root.querySelectorAll('dialog[open]')).at(-1);
  if (!question) throw new Error('no question');
  expect(text(question)).toContain('Your changes have not been saved.');
  const choice = Array.from(question.querySelectorAll<HTMLButtonElement>('bx-button button')).find(
    item => text(item) === answer,
  );
  if (!choice) throw new Error(`no answer ${answer}`);
  choice.click();
  await rounds();
  return leaving;
};
const sample = async (name: string): Promise<StaffAccount> => {
  const found = (await firstValueFrom(TestBed.inject(UsersAdminApi).list())).find(
    account => account.displayName === name,
  );
  if (!found) throw new Error(`no sample ${name}`);
  return found;
};
const toasts = (): string[] =>
  TestBed.inject(ToastService)
    .toasts()
    .map(toast => toast.message);

beforeAll(polyfillDialog);
afterEach(() => {
  jest.useRealTimers();
  localStorage.clear();
  jest.restoreAllMocks();
});

const tab = async (root: ParentNode, label: string): Promise<void> => {
  const target = Array.from(root.querySelectorAll<HTMLElement>('[role="tab"]')).find(item =>
    text(item).startsWith(label),
  );

  if (target === undefined) {
    throw new Error(`no tab ${label}`);
  }

  target.click();
  await update();
};
const names = (root: ParentNode): string[] =>
  Array.from(root.querySelectorAll('bx-card')).map(item =>
    text(item.querySelector('[role="heading"]')),
  );

describe('accountState', () => {
  const base = {
    status: 'pending',
    invitation: { state: 'open', expiresAt: '', delivery: 'queued' },
  } as const;

  it.each([
    [{ ...base, status: 'active', invitation: null }, 'active'],
    [{ ...base, status: 'deactivated', invitation: null }, 'deactivated'],
    [base, 'pending'],
    [{ ...base, invitation: { ...base.invitation, delivery: 'failed' } }, 'deliveryFailed'],
    [{ ...base, invitation: { ...base.invitation, state: 'expired' } }, 'expired'],
    [{ ...base, invitation: { ...base.invitation, state: 'revoked' } }, 'revoked'],
    [{ ...base, invitation: { ...base.invitation, state: 'invalidated' } }, 'invalidated'],
  ] as const)('names %o %s', (account, state) => {
    expect(accountState(account as never)).toBe(state);
  });

  it('ages the invitation warning: silent, minutes, hours left, then hours and days since expiry', () => {
    const now = Date.parse('2026-01-10T12:00:00Z');
    const hours = (count: number): number => count * 60 * 60 * 1000;
    const notice = (state: 'open' | 'expired', offset: number) =>
      expiryNotice(
        { state, delivery: 'accepted', expiresAt: new Date(now + offset).toISOString() },
        now,
      );

    expect(notice('open', hours(13))).toBeNull();
    expect(notice('open', hours(5) + 1)).toEqual({ key: 'soonHours', count: 6, alert: 'soon' });
    expect(notice('open', 20 * 60 * 1000)).toEqual({
      key: 'soonMinutes',
      count: 20,
      alert: 'soon',
    });
    expect(notice('open', -hours(3))).toEqual({ key: 'expiredHours', count: 3, alert: 'expired' });
    expect(notice('expired', -hours(50))).toEqual({
      key: 'expiredDays',
      count: 2,
      alert: 'expired',
    });
    expect(
      expiryNotice(
        { state: 'revoked', delivery: null, expiresAt: new Date(now).toISOString() },
        now,
      ),
    ).toBeNull();
  });

  it('takes a mail as stuck after 15 minutes in the queue, not before and not once sent', () => {
    const now = Date.parse('2026-10-29T12:00:00Z');
    const issuedAgo = (minutes: number): string =>
      new Date(now - minutes * 60_000 + INVITATION_LIFETIME_MS).toISOString();
    const open = { state: 'open', delivery: 'queued' } as const;

    expect(deliveryStuck({ ...open, expiresAt: issuedAgo(16) }, now)).toBe(true);
    expect(deliveryStuck({ ...open, expiresAt: issuedAgo(14) }, now)).toBe(false);
    expect(deliveryStuck({ ...open, delivery: 'accepted', expiresAt: issuedAgo(60) }, now)).toBe(
      false,
    );
  });
});

describe('AdminUsers', () => {
  describe('a request on its way', () => {
    it('holds a bulk confirmation open until the answers', async () => {
      const root = await open();
      const answer = new Subject<never>();
      jest.spyOn(TestBed.inject(UsersAdminApi), 'trash').mockReturnValue(answer);
      find<HTMLInputElement>(card(root, 'Carl Contact'), '.row-selection input').click();
      await update();
      await press(find(root, 'bx-list-toolbar .bulk'), 'Move to trash');
      const confirm = dialog(root);
      await press(confirm, 'Move to trash');
      expect(find<HTMLButtonElement>(confirm, 'header button').disabled).toBe(true);
    });

    it('locks the invitation until the answer and keeps what was typed', async () => {
      const root = await open();
      const answer = new Subject<never>();
      jest.spyOn(TestBed.inject(UsersAdminApi), 'invite').mockReturnValue(answer);
      await press(root, 'Invite staff member');
      const form = dialog(root);
      const address = find<HTMLInputElement>(form, 'input[type="email"]');
      address.value = 'late@example.com';
      address.dispatchEvent(new Event('input'));
      find<HTMLInputElement>(form, 'input[name="ROLE_EDITORIAL"]').click();
      await update();
      await press(form, 'Send invitation');
      expect(new Set(fieldLocks(form))).toEqual(new Set([true]));

      answer.error(new ApiError(500));
      await update();
      expect(new Set(fieldLocks(form))).toEqual(new Set([false]));
      expect(address.value).toBe('late@example.com');
    });

    it('locks the profile choice until the answer and keeps the choice', async () => {
      const root = await open();
      const answer = new Subject<never>();
      jest.spyOn(TestBed.inject(UsersAdminApi), 'changeProfiles').mockReturnValue(answer);
      await press(card(root, 'Nina New'), 'Change profiles');
      const form = dialog(root);
      const contact = find<HTMLInputElement>(form, 'input[name="ROLE_CONTACT"]');
      contact.click();
      await update();
      await press(form, 'Save profiles');
      expect(new Set(fieldLocks(form))).toEqual(new Set([true]));
      expect(find<HTMLButtonElement>(form, 'header button').disabled).toBe(true);

      answer.error(new ApiError(500));
      await update();
      expect(contact.matches(':disabled')).toBe(false);
      expect(contact.checked).toBe(true);
    });

    it('holds a confirmation open until the answer', async () => {
      const root = await open();
      const answer = new Subject<never>();
      jest.spyOn(TestBed.inject(UsersAdminApi), 'deactivate').mockReturnValue(answer);
      await press(card(root, 'Carl Contact'), 'Deactivate');
      const confirm = dialog(root);
      await press(confirm, 'Deactivate');
      expect(find<HTMLButtonElement>(confirm, 'header button').disabled).toBe(true);

      answer.error(new ApiError(500));
      await update();
      expect(find<HTMLButtonElement>(confirm, 'header button').disabled).toBe(false);
    });
  });

  it('shows every state as a text badge, and pending invitations with expiry and delivery', async () => {
    const root = await open();

    expect(Array.from(root.querySelectorAll('bx-card bx-badge')).map(text)).toEqual([
      'Active',
      'Active',
      'Active',
      'Pending',
      'Pending',
      'Delivery failed',
      'Invitation expired',
      'Invitation revoked',
      'Invitation invalidated',
      'Deactivated',
    ]);
    expect(fact(root, 'Nina New', 'Invitation valid until')).not.toBe('');
    expect(fact(root, 'Nina New', 'Invitation mail')).toBe('Sent');
    expect(fact(root, 'Nina New', 'Last sign-in')).toBe('Never');
    expect(fact(root, 'Eli Expired', 'Invitation expired on')).not.toBe('');
    expect(fact(root, 'Fay Failed', 'Invitation mail')).toBe('Could not be sent');
    expect(fact(root, 'Rob Revoked', 'Invitation valid until')).toBe('');
    expect(fact(root, 'Rob Revoked', 'Invitation mail')).toBe('Cancelled');
    expect(fact(root, 'Ada Admin', 'Profiles')).toBe('Administration');
  });

  describe('an invitation that reaches a time while the list is open (issue 3014)', () => {
    const MINUTE = 60_000;
    const invited = async (
      left: number,
      delivery: 'queued' | 'accepted',
    ): Promise<{ root: HTMLElement; page: jest.SpyInstance; pass: () => Promise<void> }> => {
      holdClock();
      const root = await answered(open(FAKE_ADMIN, '/users?view=pending'));
      await jest.advanceTimersByTimeAsync(300);
      const nina = await answered(sample('Nina New'));
      const expiresAt = new Date(Date.now() + left).toISOString();
      const account = { ...nina, invitation: { state: 'open' as const, expiresAt, delivery } };
      const api = TestBed.inject(UsersAdminApi);
      const counts = { all: 5, active: 0, pending: 1, deactivated: 0, trash: 0 };
      const page = jest
        .spyOn(api, 'page')
        .mockReturnValue(of({ items: [account], total: 1, page: 1, pages: 1, size: 25, counts }));
      root.querySelector<HTMLElement>('[role="tab"]')?.click();
      await answered(update());
      find<HTMLInputElement>(card(root, 'Nina New'), '.row-selection input').click();
      await answered(update());
      page.mockClear();
      const pass = async (): Promise<void> => {
        await jest.advanceTimersByTimeAsync(MINUTE);
        await answered(update());
      };
      return { root, page, pass };
    };
    const revokes = (root: HTMLElement): boolean =>
      [...card(root, 'Nina New').querySelectorAll('.actions button')].some(
        button => text(button.querySelector('.text')) === 'Revoke invitation',
      );

    it('is expired in the badge, the date, the warning and the actions at once', async () => {
      const { root, page, pass } = await invited(MINUTE / 2, 'accepted');
      expect([badge(root, 'Nina New'), revokes(root)]).toEqual(['Pending', true]);
      await pass();
      expect([badge(root, 'Nina New'), revokes(root)]).toEqual(['Invitation expired', false]);
      expect(fact(root, 'Nina New', 'Invitation expired on')).not.toBe('');
      expect(fact(root, 'Nina New', 'Invitation valid until')).toBe('');
      expect(text(card(root, 'Nina New').querySelector('bx-alert'))).toContain('expired');

      // Asked once, and the choice stays.
      await pass();
      await pass();
      expect(page).toHaveBeenCalledTimes(1);
      const chosen = find<HTMLInputElement>(card(root, 'Nina New'), '.row-selection input');
      expect(chosen.checked).toBe(true);
    });

    it('asks the server once before it calls a mail stuck, and keeps the list when that fails', async () => {
      const { root, page, pass } = await invited(INVITATION_LIFETIME_MS - 14.5 * MINUTE, 'queued');
      const stuck = (): boolean =>
        text(card(root, 'Nina New')).includes('MAILER_DSN') &&
        fact(root, 'Nina New', 'Invitation mail') === 'Waiting to be sent';
      const answer = page.getMockImplementation() as () => Observable<StaffAccountPage>;
      page.mockReturnValueOnce(throwError(() => new ApiError(503)));
      await pass();
      expect([page.mock.calls.length, stuck()]).toEqual([1, false]);
      expect(root.querySelector('bx-error-state')).toBeNull();

      const sent = (await firstValueFrom(answer())).items.map(item => ({
        ...item,
        invitation: item.invitation && { ...item.invitation, delivery: 'accepted' as const },
      }));
      const current = await firstValueFrom(answer());
      page.mockReturnValueOnce(of({ ...current, items: sent }));
      await pass();
      await pass();
      expect([page.mock.calls.length, stuck()]).toEqual([2, false]);
      expect(fact(root, 'Nina New', 'Invitation mail')).toBe('Sent');
    });

    it('warns about a mail that still waits after the server was asked', async () => {
      const { root, page, pass } = await invited(INVITATION_LIFETIME_MS - 14.5 * MINUTE, 'queued');
      await pass();
      await pass();
      expect(page).toHaveBeenCalledTimes(1);
      expect(text(card(root, 'Nina New'))).toContain('MAILER_DSN');
    });

    const EXPIRED =
      'The invitation of Nina New has expired in the meantime. The link no longer works.';

    it('closes the question about revoking when the invitation runs out meanwhile', async () => {
      const { root, pass } = await invited(MINUTE / 2, 'accepted');
      const revoke = jest.spyOn(TestBed.inject(UsersAdminApi), 'revokeInvitation');
      await answered(press(card(root, 'Nina New'), 'Revoke invitation'));
      expect(text(dialog(root))).toContain('Revoke the invitation of Nina New?');
      await pass();
      expect(root.querySelector('dialog[open]')).toBeNull();
      expect(toasts()).toEqual([EXPIRED]);
      await pass();
      expect(toasts()).toEqual([EXPIRED]);
      expect(revoke).not.toHaveBeenCalled();
    });

    it('looks at the clock again before it sends the revocation', async () => {
      const { root } = await invited(MINUTE / 2, 'accepted');
      const revoke = jest.spyOn(TestBed.inject(UsersAdminApi), 'revokeInvitation');
      await answered(press(card(root, 'Nina New'), 'Revoke invitation'));
      // The minute of the page has not passed yet, the invitation has.
      jest.setSystemTime(Date.now() + MINUTE / 2 + 1);
      await answered(press(dialog(root), 'Revoke invitation'));
      expect(revoke).not.toHaveBeenCalled();
      expect(root.querySelector('dialog[open]')).toBeNull();
      expect(toasts()).toEqual([EXPIRED]);
      expect(badge(root, 'Nina New')).toBe('Invitation expired');
    });

    it('closes a question that the newer list has answered', async () => {
      const { root, page, pass } = await invited(INVITATION_LIFETIME_MS - 14.5 * MINUTE, 'queued');
      const answer = page.getMockImplementation() as () => Observable<StaffAccountPage>;
      const shown = await firstValueFrom(answer());
      await answered(press(card(root, 'Nina New'), 'Deactivate'));
      page.mockReturnValueOnce(
        of({
          ...shown,
          items: shown.items.map(item => ({ ...item, status: 'deactivated' as const })),
        }),
      );
      await pass();
      expect(root.querySelector('dialog[open]')).toBeNull();
      expect(toasts()).toEqual([
        'The account changed in the meantime; the list has been reloaded.',
      ]);
    });

    it('stops warning about a link that has run out while the profiles are being chosen', async () => {
      const { root, pass } = await invited(MINUTE / 2, 'accepted');
      await answered(press(card(root, 'Nina New'), 'Change profiles'));
      const box = find<HTMLInputElement>(dialog(root), 'input[name="ROLE_CONTACT"]');
      box.click();
      await answered(update());
      const chosen = box.checked;
      expect(text(dialog(root))).toContain('The open invitation will be invalidated');
      await pass();
      expect(text(dialog(root))).not.toContain('The open invitation will be invalidated');
      expect(find<HTMLInputElement>(dialog(root), 'input[name="ROLE_CONTACT"]').checked).toBe(
        chosen,
      );
    });

    // No list never means "still valid": the clock counts for the opened account itself.
    it.each(['the minute passes', 'the button is pressed'] as const)(
      'ends the question about a link that has run out while the list cannot be read, when %s',
      async when => {
        const { root, page, pass } = await invited(1.5 * MINUTE, 'accepted');
        const revoke = jest.spyOn(TestBed.inject(UsersAdminApi), 'revokeInvitation');
        await answered(press(card(root, 'Nina New'), 'Revoke invitation'));
        page.mockReturnValue(throwError(() => new ApiError(503)));
        root.querySelector<HTMLElement>('[role="tab"][aria-selected="false"]')?.click();
        await answered(update());
        expect(root.querySelector('bx-card')).toBeNull();
        await pass();
        expect(text(dialog(root))).toContain('Revoke the invitation of Nina New?');

        if (when === 'the minute passes') await pass();
        else {
          jest.setSystemTime(Date.now() + MINUTE / 2 + 1);
          await answered(press(dialog(root), 'Revoke invitation'));
        }
        expect(root.querySelector('dialog[open]')).toBeNull();
        expect(toasts()).toEqual([EXPIRED]);
        expect(revoke).not.toHaveBeenCalled();
      },
    );

    it('does not turn the question about one invitation into one about the next', async () => {
      const { root, page, pass } = await invited(INVITATION_LIFETIME_MS - 14.5 * MINUTE, 'queued');
      const revoke = jest.spyOn(TestBed.inject(UsersAdminApi), 'revokeInvitation');
      const shown = await firstValueFrom(
        (page.getMockImplementation() as () => Observable<StaffAccountPage>)(),
      );
      await answered(press(card(root, 'Nina New'), 'Revoke invitation'));
      // Somebody else has invited again: open as well, with a link of its own.
      const expiresAt = new Date(Date.now() + INVITATION_LIFETIME_MS).toISOString();
      page.mockReturnValue(
        of({
          ...shown,
          items: shown.items.map(item => ({
            ...item,
            invitation: { state: 'open' as const, expiresAt, delivery: 'accepted' as const },
          })),
        }),
      );
      await pass();
      expect(root.querySelector('dialog[open]')).toBeNull();
      expect(toasts()).toEqual([
        'The account changed in the meantime; the list has been reloaded.',
      ]);
      expect(revoke).not.toHaveBeenCalled();

      // Asked again, it is about the new one.
      await answered(press(card(root, 'Nina New'), 'Revoke invitation'));
      await pass();
      expect(text(dialog(root))).toContain('Revoke the invitation of Nina New?');
    });

    it('lets the link run out in the profiles dialog also when the row has left the page', async () => {
      const { root, page, pass } = await invited(1.5 * MINUTE, 'accepted');
      const shown = await firstValueFrom(
        (page.getMockImplementation() as () => Observable<StaffAccountPage>)(),
      );
      await answered(press(card(root, 'Nina New'), 'Change profiles'));
      page.mockReturnValue(of({ ...shown, items: [], total: 0 }));
      root.querySelector<HTMLElement>('[role="tab"][aria-selected="false"]')?.click();
      await answered(update());
      expect(root.querySelectorAll('bx-card')).toHaveLength(0);
      expect(text(dialog(root))).toContain('The open invitation will be invalidated');
      await pass();
      await pass();
      expect(text(dialog(root))).not.toContain('The open invitation will be invalidated');
    });

    it('drops the answer of the check when a newer reading has begun', async () => {
      const { root, page } = await invited(INVITATION_LIFETIME_MS - 14.5 * MINUTE, 'queued');
      const shown = await firstValueFrom(
        (page.getMockImplementation() as () => Observable<StaffAccountPage>)(),
      );
      const named = (displayName: string): StaffAccountPage => ({
        ...shown,
        items: shown.items.map(item => ({ ...item, displayName })),
      });
      const [check, reload] = [new Subject<StaffAccountPage>(), new Subject<StaffAccountPage>()];
      page.mockReturnValueOnce(check).mockReturnValueOnce(reload);
      await jest.advanceTimersByTimeAsync(MINUTE);
      await answered(rounds());
      // A refusal has the list read again and changes no row, while the check still waits.
      jest
        .spyOn(TestBed.inject(UsersAdminApi), 'reinvite')
        .mockReturnValue(throwError(() => new ApiError(409, { code: 'state_conflict' })));
      const again = [...card(root, 'Nina New').querySelectorAll<HTMLElement>('button')].find(
        button => text(button.querySelector('.text')) === 'Invite again',
      );
      again?.click();
      await answered(rounds());
      expect(page).toHaveBeenCalledTimes(2);

      check.next(named('From the check'));
      check.complete();
      await answered(rounds());
      reload.next(named('From the reload'));
      reload.complete();
      await answered(update());
      expect(card(root, 'From the reload')).toBeDefined();
    });

    it('asks again when a slow answer crosses the time after which a mail counts as stuck', async () => {
      const { root, page, pass } = await invited(INVITATION_LIFETIME_MS - 14.5 * MINUTE, 'queued');
      const stuck = (): boolean => text(card(root, 'Nina New')).includes('MAILER_DSN');
      const shown = await firstValueFrom(
        (page.getMockImplementation() as () => Observable<StaffAccountPage>)(),
      );
      const slow = new Subject<StaffAccountPage>();
      page.mockReturnValueOnce(slow);
      root.querySelectorAll<HTMLElement>('[role="tab"]')[2]?.click();
      await answered(rounds());
      jest.setSystemTime(Date.now() + MINUTE);
      slow.next(shown);
      slow.complete();
      await answered(update());
      expect([page.mock.calls.length, stuck()]).toEqual([1, false]);

      await pass();
      expect([page.mock.calls.length, stuck()]).toEqual([2, true]);
    });
  });

  it('says that no mail transport works when an invitation mail waits too long, but not for a fresh one', async () => {
    const root = await open();

    expect(fact(root, 'quinn@example.com', 'Invitation mail')).toBe('Waiting to be sent');
    expect(text(card(root, 'quinn@example.com').querySelector('bx-alert'))).toContain('MAILER_DSN');
    expect(card(root, 'Nina New').querySelector('bx-alert')).toBeNull();
  });

  it('offers reactivation and trash for a deactivated account and no actions at all without the user actions', async () => {
    const root = await open();

    expect(card(root, 'Dan Deactivated').querySelectorAll('bx-button')).toHaveLength(2);

    TestBed.resetTestingModule();
    const limited = await open({ ...FAKE_ADMIN, permissions: ['users.read'] });

    // the button of the filters is no action
    expect(limited.querySelectorAll('bx-button:not(.opener)')).toHaveLength(0);
  });

  it('names the person in the accessible name of every row action', async () => {
    const root = await open();
    const labels = Array.from(card(root, 'Nina New').querySelectorAll('.actions button')).map(
      button => button.getAttribute('aria-label'),
    );

    expect(labels).toEqual([
      'Invite Nina New again',
      'Revoke the invitation of Nina New',
      'Change the profiles of Nina New',
      'Deactivate Nina New',
      'Move to trash: Nina New',
    ]);
  });

  describe('search, filters and sorting', () => {
    const choose = async (root: ParentNode, label: string, value: string): Promise<void> => {
      const field = Array.from(root.querySelectorAll('bx-action-bar bx-form-field')).find(item =>
        text(item.querySelector('label')).startsWith(label),
      );
      const select = field?.querySelector<HTMLSelectElement>('select');

      if (select === null || select === undefined) {
        throw new Error(`no select ${label}`);
      }

      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await update();
    };

    it('asks the API for the typed search once the typing pauses, and for a role and a status', async () => {
      holdClock();
      const root = await answered(open());
      const list = jest.spyOn(TestBed.inject(UsersAdminApi), 'list');
      const search = find<HTMLInputElement>(root, 'bx-action-bar input[type="search"]');
      // Opening the page starts a pause as well.
      await jest.advanceTimersByTimeAsync(300);

      search.value = ' NINA ';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await update();
      await jest.advanceTimersByTimeAsync(299);
      expect(list).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      await answered(update());
      expect(list).toHaveBeenLastCalledWith({ includeTrash: true, search: 'NINA' });
      expect(names(root)).toEqual(['Nina New']);
      expect(text(find(root, 'bx-action-bar [role="status"]'))).toBe('1 account shown');

      search.value = '';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await update();
      await jest.advanceTimersByTimeAsync(300);
      await answered(update());
      expect(list).toHaveBeenLastCalledWith({ includeTrash: true, search: '' });
      jest.useRealTimers();
      await choose(root, 'Profiles', 'ROLE_CONTACT');
      expect(list).toHaveBeenLastCalledWith({
        includeTrash: true,
        search: '',
        profile: 'ROLE_CONTACT',
      });
      expect(names(root)).toHaveLength(5);
      expect(text(find(root, 'bx-action-bar [role="status"]'))).toBe('5 accounts shown');
    });

    it.each([
      ['Active', 'active'],
      ['Invited', 'pending'],
      ['Deactivated', 'deactivated'],
      ['Trash', 'trash'],
    ])('restores %s from a shared address and on Back', async (label, view) => {
      const root = await open();
      const router = TestBed.inject(Router);
      await tab(root, label);
      expect(router.parseUrl(router.url).queryParams).toEqual({ view, page: '1', size: '20' });

      const address = router.url;
      TestBed.resetTestingModule();
      const reopened = await open(FAKE_ADMIN, address);
      TestBed.inject(Router).setUpLocationChangeListener();
      const selected = (): string => text(reopened.querySelector('[role=tab][aria-selected=true]'));
      expect(selected()).toContain(label);
      await tab(reopened, 'All');
      expect(selected()).toContain('All');
      expect(TestBed.inject(Router).url).not.toContain('view=');
      const row = find(reopened, 'bx-list-rows li button');
      row.focus();
      expect(document.activeElement).toBe(row);
      TestBed.inject(Location).back();
      await update();
      expect(selected()).toContain(label);
      expect(document.activeElement).toBe(reopened.querySelector('[role=tab][aria-selected=true]'));
      expect(TestBed.inject(Router).url).toBe(address);
    });

    it('shows a status view per tab with its count, and the counts follow the search and role', async () => {
      const root = await open();
      const tabs = (): string[] =>
        Array.from(root.querySelectorAll('[role="tab"]')).map(item => text(item));

      expect(tabs()).toEqual([
        'All (10)',
        'Active (3)',
        'Invited (6)',
        'Deactivated (1)',
        'Trash (0)',
      ]);
      await tab(root, 'Trash');
      expect(text(find(root, 'bx-empty-state'))).toBe('The trash is empty');
      await tab(root, 'Invited');
      expect(names(root)).toHaveLength(6);
      await tab(root, 'Deactivated');
      expect(names(root)).toEqual(['Dan Deactivated']);
      await choose(root, 'Profiles', 'ROLE_ADMIN');
      expect(tabs()).toEqual([
        'All (1)',
        'Active (1)',
        'Invited (0)',
        'Deactivated (0)',
        'Trash (0)',
      ]);
      expect(text(find(root, 'bx-empty-state h2, bx-empty-state [role="heading"]'))).toBe(
        'No account matches these filters',
      );
      await press(root, 'Clear filters');
      expect(names(root)).toHaveLength(10);
    });

    it('names the search and the profile as chips and removes one without the other', async () => {
      holdClock();
      const root = await answered(open());
      const search = find<HTMLInputElement>(root, 'bx-action-bar input[type="search"]');
      search.value = 'dan';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await update();
      await jest.advanceTimersByTimeAsync(300);
      await answered(update());
      const found = names(root);
      expect(found).toEqual(['Dan Deactivated']);
      await answered(choose(root, 'Profiles', 'ROLE_CONTACT'));
      const profile = find<HTMLSelectElement>(root, 'bx-list-filters .fields select');
      const contact = 'Profiles: ' + plainText(profile.selectedOptions[0]);
      const named = 'Search by name or e-mail: dan';
      expect(activeFilters(root)).toEqual({ chips: [named, contact], button: 'Filters (2)' });
      removeFilter(root, contact);
      await answered(update());
      expect(profile.value).toBe('');
      expect(search.value).toBe('dan');
      expect(names(root)).toEqual(found);
      expect(activeFilters(root)).toEqual({ chips: [named], button: 'Filters (1)' });
      removeFilter(root, named);
      await answered(update());
      await jest.advanceTimersByTimeAsync(300);
      await answered(update());
      expect(search.value).toBe('');
      expect(names(root)).toHaveLength(10);
      expect(activeFilters(root)).toEqual({ chips: [], button: 'Filters' });
    });

    it('sorts the cards by a column in both directions and offers to clear filters when nothing matches', async () => {
      const root = await open();

      await choose(root, 'Sort by', 'email');
      const ascending = names(root);

      expect(ascending[0]).toBe('Ada Admin');
      await choose(root, 'Order', 'desc');
      expect(names(root)).toEqual([...ascending].reverse());

      await tab(root, 'Deactivated');
      await choose(root, 'Profiles', 'ROLE_ADMIN');
      expect(text(find(root, 'bx-empty-state h2, bx-empty-state [role="heading"]'))).toBe(
        'No account matches these filters',
      );
      await press(root, 'Clear filters');
      expect(names(root)).toHaveLength(10);
    });
  });

  describe('invite dialog', () => {
    it('asks for address, optional name, language and profiles, none chosen, with a warning on the admin profile', async () => {
      const root = await open();

      await press(root, 'Invite staff member');
      const form = dialog(root);

      expect(Array.from(form.querySelectorAll('label.label')).map(text)).toEqual([
        'E-mail address *',
        'Display name (optional)',
        'Language',
      ]);
      expect(text(form.querySelector('legend'))).toBe('Profiles *');
      expect(
        Array.from(form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).map(
          box => box.checked,
        ),
      ).toEqual([false, false, false]);
      const admin = find<HTMLInputElement>(form, 'input[name="ROLE_ADMIN"]');

      expect(
        text(form.querySelector(`#${admin.getAttribute('aria-describedby') ?? ''}`)),
      ).toContain('Choose this profile only on purpose');
    });

    it('blocks the invitation without a profile and names the missing choice', async () => {
      const invite = jest.spyOn(FakeUsersAdminApi.prototype, 'invite');
      const root = await open();

      await press(root, 'Invite staff member');
      const form = dialog(root);
      const address = find<HTMLInputElement>(form, 'input[type="email"]');

      address.value = 'new@example.com';
      address.dispatchEvent(new Event('input'));
      await press(form, 'Send invitation');

      expect(invite).not.toHaveBeenCalled();
      expect(text(form.querySelector('fieldset .error'))).toBe('Choose at least one profile.');
      expect(find(form, 'bx-admin-profile-choice fieldset').getAttribute('aria-invalid')).toBe(
        'true',
      );
    });

    it('invites with the chosen profile, closes and lists the new pending account', async () => {
      const root = await open();

      await press(root, 'Invite staff member');
      const form = dialog(root);
      const address = find<HTMLInputElement>(form, 'input[type="email"]');

      address.value = ' New@Example.com ';
      address.dispatchEvent(new Event('input'));
      find<HTMLInputElement>(form, 'input[name="ROLE_EDITORIAL"]').click();
      await update();
      await press(form, 'Send invitation');

      expect(root.querySelector('dialog[open]')).toBeNull();
      expect(badge(root, 'new@example.com')).toBe('Pending');
      expect(fact(root, 'new@example.com', 'Profiles')).toBe('Editorial');
      expect(fact(root, 'new@example.com', 'Invitation mail')).toBe('Waiting to be sent');
      expect(toasts()).toEqual(['new@example.com has been invited.']);
    });

    it('says only that the address is missing after a limited invitation', async () => {
      const root = await open();
      const invite = jest
        .spyOn(FakeUsersAdminApi.prototype, 'invite')
        .mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 125 })));

      await press(root, 'Invite staff member');
      const form = dialog(root);
      const address = find<HTMLInputElement>(form, 'input[type="email"]');

      address.value = 'new@example.com';
      address.dispatchEvent(new Event('input'));
      find<HTMLInputElement>(form, 'input[name="ROLE_EDITORIAL"]').click();
      await update();
      await press(form, 'Send invitation');
      expect(form.querySelector('bx-rate-limit-notice')).not.toBeNull();
      address.value = '';
      address.dispatchEvent(new Event('input'));
      await update();
      await press(form, 'Send invitation');
      expect(invite).toHaveBeenCalledTimes(1);
      expect(form.querySelector('bx-rate-limit-notice')).toBeNull();
      expect(address.getAttribute('aria-invalid')).toBe('true');
    });

    it.each([
      [new ApiError(500), 'The change could not be saved. Please try again.'],
      [
        new ApiError(409, { code: 'account_exists' }),
        'An account with this address exists already.',
      ],
      [
        new ApiError(0, { code: 'mutation_timeout' }),
        'Result unknown. Check this item before trying again.',
      ],
      [new ApiError(502), 'Result unknown. Check this item before trying again.'],
      [null, 'Nina New has been invited.'],
    ])(
      'asks before the invitation is left, also while it runs, and says the result (%s)',
      async (failure, message) => {
        const answer = new Subject<StaffAccount>();

        jest.spyOn(FakeUsersAdminApi.prototype, 'invite').mockReturnValueOnce(answer);
        const root = await open();

        await press(root, 'Invite staff member');
        const address = find<HTMLInputElement>(dialog(root), 'input[type="email"]');

        address.value = 'nina@example.com';
        address.dispatchEvent(new Event('input'));
        find<HTMLInputElement>(dialog(root), 'input[name="ROLE_CONTACT"]').click();
        await update();
        await press(dialog(root), 'Send invitation');
        expect(find<HTMLButtonElement>(dialog(root), 'header button').disabled).toBe(true);
        await press(dialog(root), 'Cancel');
        expect(address.value).toBe('nina@example.com');
        expect(root.querySelector('dialog[open]')).not.toBeNull();

        expect(await leave(root, 'Keep editing')).toBe(false);
        expect(address.value).toBe('nina@example.com');
        expect(await leave(root, 'Discard changes')).toBe(true);
        await update();
        if (failure) answer.error(failure);
        else answer.next(await sample('Nina New'));
        await update();
        expect(toasts()).toEqual([message]);
      },
    );

    it('asks about an address or a choice that is not sent, on leaving and on closing the tab', async () => {
      const root = await open();
      const closing = (): boolean =>
        !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
      await press(root, 'Invite staff member');
      expect(closing()).toBe(false);
      const choice = find<HTMLInputElement>(dialog(root), 'input[name="ROLE_CONTACT"]');
      choice.click();
      await update();
      expect(closing()).toBe(true);
      expect(await leave(root, 'Keep editing')).toBe(false);
      expect(choice.checked).toBe(true);

      await press(dialog(root), 'Cancel');
      expect(closing()).toBe(false);
      expect(await TestBed.inject(Router).navigateByUrl('/elsewhere')).toBe(true);
    });

    it('does not call a row action failed when nobody answered, and reads the list again', async () => {
      const root = await open();
      jest
        .spyOn(TestBed.inject(UsersAdminApi), 'reinvite')
        .mockReturnValue(throwError(() => new ApiError(502)));
      const read = jest.spyOn(TestBed.inject(UsersAdminApi), 'page');
      await press(card(root, 'Nina New'), 'Invite again');
      expect(toasts()).toEqual(['Nina New: Result unknown. Check this item before trying again.']);
      expect(read).toHaveBeenCalledTimes(1);
    });

    it('promises no reload to a person who has left the list', async () => {
      const root = await open();
      const answer = new Subject<never>();
      jest.spyOn(TestBed.inject(UsersAdminApi), 'reinvite').mockReturnValue(answer);
      await press(card(root, 'Nina New'), 'Invite again');
      await TestBed.inject(Router).navigateByUrl('/elsewhere');
      await update();
      answer.error(new ApiError(409));
      await update();
      expect(toasts()).toEqual(['The change could not be saved. Please try again.']);
    });

    it('says the report of a bulk action when the list is gone', async () => {
      const root = await open();
      const answer = new Subject<never>();
      jest.spyOn(TestBed.inject(UsersAdminApi), 'trash').mockReturnValue(answer);
      find<HTMLInputElement>(card(root, 'Carl Contact'), '.row-selection input').click();
      await update();
      await press(find(root, 'bx-list-toolbar .bulk'), 'Move to trash');
      await press(dialog(root), 'Move to trash');
      await TestBed.inject(Router).navigateByUrl('/elsewhere');
      await update();
      answer.error(new ApiError(500));
      await update();
      expect(toasts().at(-1)).toContain('1 unknown');
      expect(toasts().at(-1)).toContain('Carl Contact');
    });

    describe('the step to the account that has the address', () => {
      const ASSIGN = 'Assign staff profiles to this account';
      const refused = async (): Promise<{ root: HTMLElement; read: jest.SpyInstance }> => {
        const root = await open();
        const nina = await sample('Nina New');
        const read = jest
          .spyOn(TestBed.inject(UsersAdminApi), 'profiles')
          .mockReturnValue(of(nina));
        await press(root, 'Invite staff member');
        write(dialog(root), nina.email);
        find<HTMLInputElement>(dialog(root), 'input[name="ROLE_CONTACT"]').click();
        await update();
        await press(dialog(root), 'Send invitation');
        expect(text(dialog(root))).toContain('This address already has an account.');
        return { root, read };
      };
      const write = (form: ParentNode, address: string): void => {
        const field = find<HTMLInputElement>(form, 'input[type="email"]');
        field.value = address;
        field.dispatchEvent(new Event('input'));
      };

      it('is offered for the address that was asked, and is gone once the address is corrected', async () => {
        const { root, read } = await refused();
        write(dialog(root), 'corrected@example.com');
        await update();
        expect(text(dialog(root))).not.toContain('This address already has an account.');
        await expect(press(dialog(root), ASSIGN)).rejects.toThrow('no button');
        expect(read).not.toHaveBeenCalled();
      });

      it('asks before it throws away more than the address', async () => {
        const { root, read } = await refused();
        const form = dialog(root);
        const contact = find<HTMLInputElement>(form, 'input[name="ROLE_CONTACT"]');
        const answer = async (label: string): Promise<void> => {
          await press(form, ASSIGN);
          const question = Array.from(root.querySelectorAll('dialog[open]')).at(-1);
          if (!question) throw new Error('no question');
          expect(text(question)).toContain('Your changes have not been saved.');
          await press(question, label);
        };

        await answer('Keep editing');
        expect(read).not.toHaveBeenCalled();
        expect(contact.checked).toBe(true);
        expect(find<HTMLInputElement>(form, 'input[type="email"]').value).toBe('nina@example.com');

        await answer('Discard changes');
        expect(read).toHaveBeenCalledTimes(1);
        expect(text(find(dialog(root), 'h2'))).toBe('Profiles of Nina New');
      });

      it('goes on without a question when nothing but the address is typed', async () => {
        const { root } = await refused();
        find<HTMLInputElement>(dialog(root), 'input[name="ROLE_CONTACT"]').click();
        await update();
        await press(dialog(root), ASSIGN);
        expect(text(find(dialog(root), 'h2'))).toBe('Profiles of Nina New');
      });
    });

    it.each([false, true])(
      'explains the reserved address, in trash=%s, on the address field',
      async inTrash => {
        const root = await open();
        if (inTrash) {
          await press(card(root, 'Nina New'), 'Move to trash');
          await press(dialog(root), 'Move to trash');
        }

        await press(root, 'Invite staff member');
        const form = dialog(root);
        const address = find<HTMLInputElement>(form, 'input[type="email"]');

        address.value = 'nina@example.com';
        address.dispatchEvent(new Event('input'));
        find<HTMLInputElement>(form, 'input[name="ROLE_CONTACT"]').click();
        await update();
        await press(form, 'Send invitation');

        expect(text(form.querySelector('bx-form-field .error'))).toBe(
          inTrash
            ? 'This account is in the trash. Restore it from the Users trash view instead of inviting it again.'
            : 'An account with this address exists already.',
        );
        expect(root.querySelectorAll('bx-card')).toHaveLength(inTrash ? 9 : 10);
      },
    );
  });

  describe('profile change', () => {
    /** The list shows one account, that of Carl Contact, who holds the profile Customer as well. */
    async function carlIsCustomerToo(root: HTMLElement): Promise<StaffAccount> {
      const both: StaffAccount = {
        ...(await sample('Carl Contact')),
        profiles: ['ROLE_CONTACT', 'ROLE_CUSTOMER'],
      };
      jest.spyOn(FakeUsersAdminApi.prototype, 'page').mockReturnValue(
        of({
          items: [both],
          size: 20,
          total: 1,
          page: 1,
          pages: 1,
          counts: { all: 1, active: 1, pending: 0, deactivated: 0, trash: 0 },
        }),
      );
      await tab(root, 'Active');
      return both;
    }

    it('retains profile choices on timeout, with shared recovery inside the dialog', async () => {
      const root = await open();
      const api = TestBed.inject(UsersAdminApi);
      const change = jest
        .spyOn(api, 'changeProfiles')
        .mockReturnValue(throwError(() => new ApiError(0, { code: 'mutation_timeout' })));
      await press(card(root, 'Nina New'), 'Change profiles');
      const form = dialog(root);
      const contact = find<HTMLInputElement>(form, 'input[name="ROLE_CONTACT"]');
      contact.click();
      await update();
      await press(form, 'Save profiles');
      expect(contact.checked).toBe(true);
      expect(text(form)).toContain('The save outcome is unknown.');
      expect(text(form)).not.toContain('The action could not be completed.');
      expect(change).toHaveBeenCalledTimes(1);
      await press(form, 'Retry save');
      expect(change).toHaveBeenCalledTimes(2);
      expect(change).toHaveBeenLastCalledWith(
        expect.any(String),
        expect.arrayContaining(['ROLE_CONTACT']),
      );
      await press(form, 'Reload saved details');
      expect(root.querySelector('bx-admin-profiles-dialog dialog[open]')).toBeNull();
      expect(badge(root, 'Nina New')).toBe('Pending');
    });

    it.each([
      [null, 'The profiles of Carl Contact have been changed.'],
      [new ApiError(500), 'The change could not be saved. Please try again.'],
      [new ApiError(409, { code: 'last_admin' }), 'At least one administrator must remain'],
    ])(
      'asks before a choice is left, also while it is saved, and says the result (%s)',
      async (failure, message) => {
        const root = await open();
        const answer = new Subject<StaffAccount>();
        jest.spyOn(TestBed.inject(UsersAdminApi), 'changeProfiles').mockReturnValue(answer);
        await press(card(root, 'Carl Contact'), 'Change profiles');
        const choice = find<HTMLInputElement>(dialog(root), 'input[name="ROLE_EDITORIAL"]');
        choice.click();
        await update();
        expect(await leave(root, 'Keep editing')).toBe(false);
        expect(choice.checked).toBe(true);

        await press(dialog(root), 'Save profiles');
        expect(await leave(root, 'Discard changes')).toBe(true);
        await update();
        if (failure) answer.error(failure);
        else answer.next(await sample('Carl Contact'));
        await update();
        expect(toasts()).toEqual([message]);
      },
    );

    it('warns first that the open invitation dies, then offers to invite again', async () => {
      const reinvite = jest.spyOn(FakeUsersAdminApi.prototype, 'reinvite');
      const root = await open();

      await press(card(root, 'Nina New'), 'Change profiles');
      let form = dialog(root);

      expect(text(form.querySelector('bx-alert'))).toContain(
        'The open invitation will be invalidated',
      );
      expect(find<HTMLInputElement>(form, 'input[name="ROLE_EDITORIAL"]').checked).toBe(true);
      find<HTMLInputElement>(form, 'input[name="ROLE_CONTACT"]').click();
      await update();
      await press(form, 'Save profiles');

      form = dialog(root);
      expect(text(form)).toContain('the earlier link no longer works');
      expect(badge(root, 'Nina New')).toBe('Invitation invalidated');
      expect(fact(root, 'Nina New', 'Profiles')).toBe('Editorial, Contact service');

      await press(form, 'Invite again');

      expect(reinvite).toHaveBeenCalledTimes(1);
      expect(root.querySelector('dialog[open]')).toBeNull();
      expect(badge(root, 'Nina New')).toBe('Pending');
      expect(toasts()).toEqual([
        'The profiles of Nina New have been changed.',
        'A new invitation to Nina New is on its way.',
      ]);
    });

    it('says that an invitation went out, not a change, when the page is left while it is sent', async () => {
      const root = await open();
      const answer = new Subject<StaffAccount>();
      jest.spyOn(TestBed.inject(UsersAdminApi), 'reinvite').mockReturnValue(answer);
      await press(card(root, 'Nina New'), 'Change profiles');
      find<HTMLInputElement>(dialog(root), 'input[name="ROLE_CONTACT"]').click();
      await update();
      await press(dialog(root), 'Save profiles');
      await press(dialog(root), 'Invite again');
      expect(await leave(root, 'Discard changes')).toBe(true);
      await update();
      answer.next(await sample('Nina New'));
      await update();
      expect(toasts().at(-1)).toBe('A new invitation to Nina New is on its way.');
    });

    it('keeps the profile Customer of an account when the module is off and does not show it', async () => {
      const root = await open();
      const both = await carlIsCustomerToo(root);
      const change = jest.spyOn(FakeUsersAdminApi.prototype, 'changeProfiles');
      await press(card(root, 'Carl Contact'), 'Change profiles');
      expect(dialog(root).querySelector('input[name="ROLE_CUSTOMER"]')).toBeNull();
      find<HTMLInputElement>(dialog(root), 'input[name="ROLE_EDITORIAL"]').click();
      await update();
      await press(dialog(root), 'Save profiles');
      expect(change).toHaveBeenCalledWith(both.id, [
        'ROLE_EDITORIAL',
        'ROLE_CONTACT',
        'ROLE_CUSTOMER',
      ]);
    });

    describe('taking the customer access away', () => {
      type Change = jest.SpyInstance<
        ReturnType<UsersAdminApi['changeProfiles']>,
        Parameters<UsersAdminApi['changeProfiles']>
      >;
      const refusal = (code: string): ReturnType<UsersAdminApi['changeProfiles']> =>
        throwError(() => new ApiError(409, { code }));

      /** The dialog of Carl Contact with one more profile ticked; the first save is refused with the code. */
      async function refused(code: string): Promise<{ root: HTMLElement; change: Change }> {
        const change = jest
          .spyOn(FakeUsersAdminApi.prototype, 'changeProfiles')
          .mockReturnValueOnce(refusal(code));
        const root = await open();

        await press(card(root, 'Carl Contact'), 'Change profiles');
        find<HTMLInputElement>(dialog(root), 'input[name="ROLE_EDITORIAL"]').click();
        await update();
        await press(dialog(root), 'Save profiles');

        return { root, change };
      }

      it('asks what is lost and what stays, and only its button says it on purpose', async () => {
        const { root, change } = await refused('customer_access_removal');
        const id = (await sample('Carl Contact')).id;

        expect(text(dialog(root))).toContain('Take the profile Customer away from Carl Contact?');
        expect(text(dialog(root))).toContain('are erased for good');
        expect(text(dialog(root))).toContain(
          'The staff account stays, with its name, its language and the sign-in to the administration',
        );
        expect(dialog(root).querySelector('form')).toBeNull();
        expect(document.activeElement).toBe(find(dialog(root), '.question'));
        expect(fact(root, 'Carl Contact', 'Profiles')).toBe('Contact service');
        expect(change.mock.calls).toEqual([[id, ['ROLE_EDITORIAL', 'ROLE_CONTACT']]]);

        await press(dialog(root), 'Take profile Customer away');

        expect(change.mock.calls[1]).toEqual([id, ['ROLE_EDITORIAL', 'ROLE_CONTACT'], true]);
        expect(root.querySelector('dialog[open]')).toBeNull();
        expect(fact(root, 'Carl Contact', 'Profiles')).toBe('Editorial, Contact service');
      });

      it('sends every tick as it is now in the one confirmed request', async () => {
        const change = jest
          .spyOn(FakeUsersAdminApi.prototype, 'changeProfiles')
          .mockReturnValueOnce(refusal('customer_access_removal'));
        const root = await open({
          ...FAKE_ADMIN,
          modules: [...(FAKE_ADMIN.modules ?? []), 'customers'],
        });

        await carlIsCustomerToo(root);
        await press(card(root, 'Carl Contact'), 'Change profiles');
        find<HTMLInputElement>(dialog(root), 'input[name="ROLE_CUSTOMER"]').click();
        find<HTMLInputElement>(dialog(root), 'input[name="ROLE_EDITORIAL"]').click();
        await update();
        await press(dialog(root), 'Save profiles');
        await press(dialog(root), 'Take profile Customer away');

        expect(change.mock.calls.map(([, profiles, removal]) => [profiles, removal])).toEqual([
          [['ROLE_EDITORIAL', 'ROLE_CONTACT'], undefined],
          [['ROLE_EDITORIAL', 'ROLE_CONTACT'], true],
        ]);
      });

      it('puts the tick back on "Cancel" and keeps the other choices', async () => {
        const { root, change } = await refused('customer_access_removal');
        const id = (await sample('Carl Contact')).id;

        await press(dialog(root), 'Cancel');

        expect(text(find(dialog(root), 'h2'))).toBe('Profiles of Carl Contact');
        expect(find<HTMLInputElement>(dialog(root), 'input[name="ROLE_EDITORIAL"]').checked).toBe(
          true,
        );
        await press(dialog(root), 'Save profiles');

        expect(change.mock.calls[1]).toEqual([
          id,
          ['ROLE_EDITORIAL', 'ROLE_CONTACT', 'ROLE_CUSTOMER'],
        ]);
      });

      it('is locked while the answer to the question is on its way', async () => {
        const { root, change } = await refused('customer_access_removal');
        const answer = new Subject<StaffAccount>();

        change.mockReturnValueOnce(answer);
        await press(dialog(root), 'Take profile Customer away');
        await press(dialog(root), 'Take profile Customer away');

        expect(change).toHaveBeenCalledTimes(2);
        expect(find(dialog(root), '.content').getAttribute('aria-busy')).toBe('true');
        expect(
          Array.from(dialog(root).querySelectorAll<HTMLButtonElement>('bx-button button'))
            .filter(button => text(button.querySelector('.text')) === 'Cancel')
            .map(button => button.disabled),
        ).toEqual([true]);
        answer.error(new ApiError(503, {}));
        await update();
      });

      const timeout = (): ReturnType<UsersAdminApi['changeProfiles']> =>
        throwError(() => new ApiError(0, { code: 'mutation_timeout' }));
      const UNKNOWN = 'Result unknown. Check this item before trying again.';
      const labels = (root: ParentNode): string[] =>
        Array.from(root.querySelectorAll('bx-button button .text'), text);
      const onPurpose = (change: Change): number =>
        change.mock.calls.filter(([, , removal]) => removal === true).length;

      it('offers no retry of a removal that timed out, so a later one is asked about again', async () => {
        const { root, change } = await refused('customer_access_removal');

        change.mockReturnValueOnce(timeout());
        await press(dialog(root), 'Take profile Customer away');
        expect(labels(dialog(root))).not.toContain('Retry save');
        expect(text(dialog(root))).toContain(UNKNOWN);
        expect(onPurpose(change)).toBe(1);

        await press(dialog(root), 'Cancel');
        await press(card(root, 'Carl Contact'), 'Change profiles');
        expect(labels(dialog(root))).not.toContain('Retry save');
        find<HTMLInputElement>(dialog(root), 'input[name="ROLE_EDITORIAL"]').click();
        await update();
        change.mockReturnValueOnce(refusal('customer_access_removal'));
        await press(dialog(root), 'Save profiles');

        expect(text(dialog(root))).toContain('Take the profile Customer away from Carl Contact?');
        expect(onPurpose(change)).toBe(1);
        await press(dialog(root), 'Take profile Customer away');
        expect(onPurpose(change)).toBe(2);
      });

      it('says only how long to wait when the confirmed removal is limited', async () => {
        const { root, change } = await refused('customer_access_removal');

        change.mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 125 })));
        await press(dialog(root), 'Take profile Customer away');
        expect(dialog(root).querySelector('bx-alert[data-tone=error]')).toBeNull();
        expect(dialog(root).querySelector('bx-rate-limit-notice')).not.toBeNull();
        expect(labels(dialog(root))).not.toContain('Retry save');
        await press(dialog(root), 'Take profile Customer away');
        expect(onPurpose(change)).toBe(2);
      });

      it.each([
        ['the question', 'Cancel', new ApiError(0, { code: 'mutation_timeout' })],
        ['the question', 'Cancel', new ApiError(0)],
        ['the question', 'Cancel', new ApiError(502)],
        ['the question', 'Close', new ApiError(0)],
        ['the question after a second try that failed', 'Cancel', new ApiError(0)],
        ['the choice', 'Cancel', new ApiError(0)],
      ])(
        'reads the list again when %s is left with "%s" after a change that arrived without an answer (%s)',
        async (step, way, lost) => {
          const persist = FakeUsersAdminApi.prototype.changeProfiles;
          const change = jest.spyOn(FakeUsersAdminApi.prototype, 'changeProfiles');

          if (step !== 'the choice') change.mockReturnValueOnce(refusal('customer_access_removal'));
          change.mockImplementationOnce(function (this: FakeUsersAdminApi, ...args) {
            return persist.apply(this, args).pipe(switchMap(() => throwError(() => lost)));
          });
          const root = await open();

          await press(card(root, 'Carl Contact'), 'Change profiles');
          find<HTMLInputElement>(dialog(root), 'input[name="ROLE_EDITORIAL"]').click();
          await update();
          await press(dialog(root), 'Save profiles');
          if (step !== 'the choice') await press(dialog(root), 'Take profile Customer away');
          if (step.includes('second')) {
            change.mockReturnValueOnce(throwError(() => new ApiError(500)));
            await press(dialog(root), 'Take profile Customer away');
          }
          expect(fact(root, 'Carl Contact', 'Profiles')).toBe('Contact service');
          if (way === 'Cancel') await press(dialog(root), 'Cancel');
          else {
            find(dialog(root), 'header button').click();
            await update();
          }

          expect(root.querySelector('dialog[open]')).toBeNull();
          expect(toasts()).toEqual(['Carl Contact: ' + UNKNOWN]);
          expect(fact(root, 'Carl Contact', 'Profiles')).toBe('Editorial, Contact service');
        },
      );

      it('goes back to the choice with the reason when the server refuses the confirmed removal', async () => {
        const { root, change } = await refused('customer_access_removal');

        change.mockReturnValueOnce(refusal('last_admin'));
        await press(dialog(root), 'Take profile Customer away');

        expect(text(dialog(root))).toContain('At least one administrator must remain');
        expect(dialog(root).querySelector('form')).not.toBeNull();
        expect(document.activeElement).toBe(find(dialog(root), '.refused'));
        expect(labels(dialog(root))).not.toContain('Take profile Customer away');
      });

      it('says why it is not possible while the module Customers is off, and offers no button for it', async () => {
        const { root, change } = await refused('customers_module_off');

        expect(text(dialog(root))).toContain(
          'cannot be taken away while the module Customers is switched off. Switch the module on under Modules first.',
        );
        expect(text(dialog(root))).not.toContain('Take profile Customer away');
        expect(dialog(root).querySelector('form')).not.toBeNull();
        expect(document.activeElement).toBe(find(dialog(root), '.module-off'));
        await press(dialog(root), 'Save profiles');

        expect(change.mock.calls[1]?.[1]).toEqual([
          'ROLE_EDITORIAL',
          'ROLE_CONTACT',
          'ROLE_CUSTOMER',
        ]);
      });
    });

    it('applies a late answer to the list only, never to the dialog of another person', async () => {
      const answer = new Subject<StaffAccount>();
      const reinvite = jest.spyOn(FakeUsersAdminApi.prototype, 'reinvite');

      const persistProfiles = FakeUsersAdminApi.prototype.changeProfiles;
      jest.spyOn(FakeUsersAdminApi.prototype, 'changeProfiles').mockReturnValueOnce(answer);
      const root = await open();

      await press(card(root, 'Nina New'), 'Change profiles');
      find<HTMLInputElement>(dialog(root), 'input[name="ROLE_CONTACT"]').click();
      await update();
      await press(dialog(root), 'Save profiles');
      await press(dialog(root), 'Cancel');
      await press(card(root, 'quinn@example.com'), 'Change profiles');

      const nina = (await firstValueFrom(TestBed.inject(UsersAdminApi).list())).find(
        item => item.email === 'nina@example.com',
      );

      if (nina === undefined || nina.invitation === null) {
        throw new Error('no pending sample Nina');
      }

      // The paged list re-reads the server after a mutation: persist the delayed fake write before answering.
      const persisted = await firstValueFrom(
        persistProfiles.call(TestBed.inject(UsersAdminApi) as FakeUsersAdminApi, nina.id, [
          'ROLE_EDITORIAL',
          'ROLE_CONTACT',
        ]),
      );
      answer.next(persisted);
      answer.complete();
      await update();

      expect(text(find(dialog(root), 'h2'))).toBe('Profiles of quinn@example.com');
      expect(text(dialog(root))).not.toContain('the earlier link no longer works');
      expect(text(dialog(root))).toContain('Save profiles');
      expect(badge(root, 'Nina New')).toBe('Invitation invalidated');
      expect(reinvite).not.toHaveBeenCalled();
    });

    it('changes an active account without a warning and closes', async () => {
      const root = await open();

      await press(card(root, 'Carl Contact'), 'Change profiles');
      const form = dialog(root);

      expect(form.querySelector('bx-alert')).toBeNull();
      find<HTMLInputElement>(form, 'input[name="ROLE_EDITORIAL"]').click();
      await update();
      await press(form, 'Save profiles');

      expect(root.querySelector('dialog[open]')).toBeNull();
      expect(fact(root, 'Carl Contact', 'Profiles')).toBe('Editorial, Contact service');
    });

    it('explains why the last administrator keeps the profile and changes nothing', async () => {
      jest
        .spyOn(FakeUsersAdminApi.prototype, 'changeProfiles')
        .mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'last_admin' })));
      const root = await open();

      await press(card(root, 'Carl Contact'), 'Change profiles');
      const form = dialog(root);

      find<HTMLInputElement>(form, 'input[name="ROLE_EDITORIAL"]').click();
      await update();
      await press(form, 'Save profiles');

      expect(text(dialog(root))).toContain('At least one administrator must remain');
      expect(fact(root, 'Carl Contact', 'Profiles')).toBe('Contact service');
    });
  });

  describe('deactivation', () => {
    it('asks for a confirmation that names the person, then deactivates', async () => {
      const root = await open();

      await press(card(root, 'Carl Contact'), 'Deactivate');
      const confirm = dialog(root);

      expect(text(confirm.querySelector('h2'))).toBe('Deactivate Carl Contact?');
      expect(text(confirm)).toContain('contact@example.com is signed out everywhere');
      await press(confirm, 'Deactivate');

      expect(root.querySelector('dialog[open]')).toBeNull();
      expect(badge(root, 'Carl Contact')).toBe('Deactivated');
      expect(toasts()).toEqual(['Carl Contact has been deactivated.']);
    });

    it('keeps a late last_admin refusal out of the confirmation for another person', async () => {
      const answer = new Subject<StaffAccount>();

      jest.spyOn(FakeUsersAdminApi.prototype, 'deactivate').mockReturnValueOnce(answer);
      const root = await open();

      await press(card(root, 'Eda Editorial'), 'Deactivate');
      await press(dialog(root), 'Deactivate');
      await press(dialog(root), 'Cancel');
      await press(card(root, 'Carl Contact'), 'Deactivate');
      answer.error(new ApiError(409, { code: 'last_admin' }));
      await update();

      expect(text(find(dialog(root), 'h2'))).toBe('Deactivate Carl Contact?');
      expect(dialog(root).querySelector('bx-alert')).toBeNull();
      expect(badge(root, 'Eda Editorial')).toBe('Active');
      expect(toasts()).toEqual(['At least one administrator must remain']);
    });

    it('explains a 409 last_admin and leaves the list as it was', async () => {
      jest
        .spyOn(FakeUsersAdminApi.prototype, 'deactivate')
        .mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'last_admin' })));
      const root = await open();

      await press(card(root, 'Eda Editorial'), 'Deactivate');
      await press(dialog(root), 'Deactivate');

      expect(text(dialog(root))).toContain(
        'This is the only active administrator and cannot be deactivated',
      );
      expect(badge(root, 'Eda Editorial')).toBe('Active');
      expect(toasts()).toEqual([]);
    });
  });

  describe('trash lifecycle', () => {
    const buttons = (root: ParentNode, name: string): string[] =>
      Array.from(card(root, name).querySelectorAll('bx-button .text')).map(item => text(item));

    it('asks for a confirmation that names the person, then removes the account from the list', async () => {
      const root = await open();

      await press(card(root, 'Carl Contact'), 'Move to trash');
      const confirm = dialog(root);

      expect(text(confirm.querySelector('h2'))).toBe('Move "Carl Contact" to trash?');
      expect(text(confirm)).toContain('cannot sign in while it is in the trash');
      expect(text(confirm)).toContain('Assigned contact requests become unassigned');
      await press(confirm, 'Move to trash');

      expect(root.querySelector('dialog[open]')).toBeNull();
      expect(() => card(root, 'Carl Contact')).toThrow('no card Carl Contact');
      expect(toasts()).toEqual(['"Carl Contact" is in the trash.']);
      await tab(root, 'Trash');
      expect(badge(root, 'Carl Contact')).toBe('Trash');
      expect(buttons(root, 'Carl Contact')).toEqual(['Restore', 'Delete permanently']);
      await press(card(root, 'Carl Contact'), 'Restore');
      expect(text(dialog(root))).toContain('Old sessions and access links remain invalid');
      expect(text(dialog(root))).toContain('Returns to: Active.');
      await press(dialog(root), 'Restore');
      expect(document.activeElement).toBe(root.querySelector('[role=tab][aria-selected=true]'));
      expect(names(root)).toEqual([]);
      await tab(root, 'All');
      expect(badge(root, 'Carl Contact')).toBe('Active');
      const remove = jest.spyOn(TestBed.inject(UsersAdminApi), 'remove');
      await press(card(root, 'Carl Contact'), 'Move to trash');
      await press(dialog(root), 'Move to trash');
      await tab(root, 'Trash');
      await press(card(root, 'Carl Contact'), 'Delete permanently');
      expect(text(dialog(root))).toContain('cannot be restored');
      expect(text(dialog(root))).toContain('Legal texts they wrote stay');
      await press(dialog(root), 'Cancel');
      expect(remove).not.toHaveBeenCalled();
      await press(card(root, 'Carl Contact'), 'Delete permanently');
      await press(dialog(root), 'Delete permanently');
      expect(remove).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(root.querySelector('[role=tab][aria-selected=true]'));
      expect(names(root)).toEqual([]);
      await tab(root, 'All');
      expect(names(root)).not.toContain('Carl Contact');
      expect(badge(root, 'Eda Editorial')).toBe('Active');
    });

    it('offers the deletion for a deactivated account and not for the own account', async () => {
      const root = await open();

      expect(buttons(root, 'Dan Deactivated')).toEqual(['Reactivate', 'Move to trash']);
      expect(buttons(root, 'Ada Admin')).not.toContain('Move to trash');
      expect(buttons(root, 'Ada Admin')).not.toContain('Deactivate');
      expect(buttons(root, 'Ada Admin')).not.toContain('Change profiles');
    });

    it('offers no deletion without the right', async () => {
      const root = await open({
        ...FAKE_ADMIN,
        permissions: FAKE_ADMIN.permissions.filter(action => action !== 'users.delete'),
      });

      expect(buttons(root, 'Carl Contact')).not.toContain('Move to trash');
    });

    it.each([
      ['last_admin', 'This is the only active administrator and cannot be moved to trash'],
      ['own_account', 'Your own access cannot be changed here'],
    ])('explains a 409 %s and leaves the list as it was', async (code, message) => {
      jest
        .spyOn(FakeUsersAdminApi.prototype, 'trash')
        .mockReturnValueOnce(throwError(() => new ApiError(409, { code })));
      const root = await open();

      await press(card(root, 'Carl Contact'), 'Move to trash');
      await press(dialog(root), 'Move to trash');

      expect(text(dialog(root))).toContain(message);
      expect(
        Array.from(dialog(root).querySelectorAll('bx-button .text')).map(text).filter(Boolean),
      ).toEqual(['Cancel']);
      expect(badge(root, 'Carl Contact')).toBe('Active');
      expect(toasts()).toEqual([]);
    });

    it('reloads the list when the account is already gone', async () => {
      const root = await open();

      jest
        .spyOn(FakeUsersAdminApi.prototype, 'trash')
        .mockReturnValueOnce(throwError(() => new ApiError(404)));
      await press(card(root, 'Carl Contact'), 'Move to trash');
      await press(dialog(root), 'Move to trash');

      expect(toasts()).toEqual([
        'The account changed in the meantime; the list has been reloaded.',
      ]);
    });
  });

  it('revokes an open invitation after a confirmation', async () => {
    const root = await open();

    await press(card(root, 'Nina New'), 'Revoke invitation');
    await press(dialog(root), 'Revoke invitation');

    expect(badge(root, 'Nina New')).toBe('Invitation revoked');
  });
});

describe('explicit account reactivation', () => {
  it('reactivates a deactivated row and selected accounts with unchanged profiles', async () => {
    const root = await open();
    const api = TestBed.inject(UsersAdminApi);
    const accounts = await firstValueFrom(api.list());
    const target = accounts.find(account => account.status === 'deactivated');
    expect(target).toBeDefined();
    if (!target) throw new Error('Missing deactivated fixture');
    await tab(root, 'Deactivated');
    await press(card(root, target.displayName ?? target.email), 'Reactivate');
    expect(text(dialog(root))).toContain('Old sessions and links stay invalid');
    expect(text(dialog(root))).toContain('Notify Dan Deactivated by e-mail');
    expect(dialog(root).querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(
      false,
    );
    await press(dialog(root), 'Reactivate');
    expect(
      (await firstValueFrom(api.list())).find(account => account.id === target.id)?.profiles,
    ).toEqual(target.profiles);
    expect(
      (await firstValueFrom(api.list())).find(account => account.id === target.id)?.status,
    ).toBe('active');
    await tab(root, 'All');
    await press(card(root, target.displayName ?? target.email), 'Deactivate');
    await press(dialog(root), 'Deactivate');
    const check = card(root, target.displayName ?? target.email).querySelector<HTMLInputElement>(
      'input[type="checkbox"]',
    );
    if (!check) throw new Error('Missing account checkbox');
    check.click();
    await update();
    await press(root, 'Reactivate selected');
    expect(text(dialog(root))).toContain('Accounts without a password need a new invitation.');
    await press(dialog(root), 'Reactivate');
    expect(
      (await firstValueFrom(api.list())).find(account => account.id === target.id)?.status,
    ).toBe('active');
  });
});

describe('visible Users bulk deactivation', () => {
  const choose = async (root: HTMLElement, name: string): Promise<void> => {
    find<HTMLInputElement>(card(root, name), '.row-selection input').click();
    await update();
  };
  it('moves selected accounts, restores their prior states and purges only from the trash', async () => {
    const root = await open();
    const api = TestBed.inject(UsersAdminApi);
    const remove = jest.spyOn(api, 'remove');
    await choose(root, 'Carl Contact');
    await choose(root, 'Nina New');
    await press(find(root, 'bx-list-toolbar .bulk'), 'Move to trash');
    await press(dialog(root), 'Move to trash');
    expect(names(root)).not.toContain('Carl Contact');
    await tab(root, 'Trash');
    expect(names(root)).toEqual(['Carl Contact', 'Nina New']);
    await press(card(root, 'Nina New'), 'Restore');
    expect(text(dialog(root))).toContain('Returns to: Pending.');
    expect(text(dialog(root))).toContain('A new invitation is needed');
    await press(dialog(root), 'Cancel');
    find<HTMLInputElement>(root, 'bx-list-select-all input').click();
    await update();
    await press(find(root, 'bx-list-toolbar .bulk'), 'Restore');
    await press(dialog(root), 'Restore');
    expect(names(root)).toEqual([]);
    await tab(root, 'All');
    expect(badge(root, 'Carl Contact')).toBe('Active');
    const restored = await firstValueFrom(api.list());
    expect(restored.find(account => account.displayName === 'Nina New')?.status).toBe('pending');
    expect(Array.from(root.querySelectorAll('bx-button .text')).map(text)).not.toContain(
      'Delete permanently',
    );
    await choose(root, 'Carl Contact');
    await choose(root, 'Nina New');
    await press(find(root, 'bx-list-toolbar .bulk'), 'Move to trash');
    await press(dialog(root), 'Move to trash');
    await tab(root, 'Trash');
    find<HTMLInputElement>(root, 'bx-list-select-all input').click();
    await update();
    await press(find(root, 'bx-list-toolbar .bulk'), 'Delete permanently');
    expect(text(dialog(root))).toContain('cannot be undone');
    await press(dialog(root), 'Cancel');
    expect(remove).not.toHaveBeenCalled();
    await press(find(root, 'bx-list-toolbar .bulk'), 'Delete permanently');
    await press(dialog(root), 'Delete permanently');
    expect(remove).toHaveBeenCalledTimes(2);
    expect(names(root)).toEqual([]);
    await tab(root, 'All');
    expect(names(root)).not.toContain('Carl Contact');
    expect(names(root)).not.toContain('Nina New');
    expect(badge(root, 'Eda Editorial')).toBe('Active');
  });

  it('names skipped own-account and last-administrator rows without changing the sentinel', async () => {
    const root = await open();
    const api = TestBed.inject(UsersAdminApi);
    const accounts = await firstValueFrom(api.list());
    const last = accounts.find(account => account.displayName === 'Eda Editorial');
    if (!last) throw new Error('Missing last-admin race fixture');
    const original = api.trash.bind(api);
    const move = jest
      .spyOn(api, 'trash')
      .mockImplementation((id, options) =>
        id === last.id
          ? throwError(() => new ApiError(409, { code: 'last_admin' }))
          : original(id, options),
      );
    await choose(root, 'Ada Admin');
    await choose(root, 'Carl Contact');
    await choose(root, 'Eda Editorial');
    await press(find(root, 'bx-list-toolbar .bulk'), 'Move to trash');
    await press(dialog(root), 'Move to trash');
    expect(move).toHaveBeenCalledTimes(2);
    const result = text(root.querySelector('bx-list-report'));
    expect(result).toContain('1 moved to the trash');
    expect(result).toContain('2 skipped');
    expect(result).toContain('Ada Admin');
    expect(result).toContain('Eda Editorial');
    expect(badge(root, 'Ada Admin')).toBe('Active');
    expect(badge(root, 'Eda Editorial')).toBe('Active');
    expect(badge(root, 'Nina New')).toBe('Pending');
  });

  it('closes a pending restore and hides all trash actions when delete permission is lost', async () => {
    const root = await open();
    const restore = jest.spyOn(TestBed.inject(UsersAdminApi), 'restore');
    await press(card(root, 'Carl Contact'), 'Move to trash');
    await press(dialog(root), 'Move to trash');
    await tab(root, 'Trash');
    await choose(root, 'Carl Contact');
    await press(find(root, 'bx-list-toolbar .bulk'), 'Restore');
    await TestBed.inject(AdminSession).update({
      ...FAKE_ADMIN,
      permissions: FAKE_ADMIN.permissions.filter(permission => permission !== 'users.delete'),
    });
    await update();
    expect(root.querySelector('dialog[open]')).toBeNull();
    expect(root.querySelector('bx-list-toolbar[data-bulk]')).toBeNull();
    expect(card(root, 'Carl Contact').querySelectorAll('bx-button')).toHaveLength(0);
    expect(restore).not.toHaveBeenCalled();
  });

  it('confirms once, cancels, then changes non-adjacent rows and preserves the sentinel', async () => {
    const root = await open();
    const api = TestBed.inject(UsersAdminApi);
    const before = await firstValueFrom(api.list());
    const deactivate = jest.spyOn(api, 'deactivate');
    await choose(root, 'Carl Contact');
    const page = find<HTMLInputElement>(root, 'bx-list-select-all input');
    expect(page.indeterminate).toBe(true);
    await press(root, 'Deactivate selected');
    expect(text(dialog(root))).toContain('Apply "Deactivate" to 1 selected item?');
    await press(dialog(root), 'Cancel');
    expect(deactivate).not.toHaveBeenCalled();
    await choose(root, 'Nina New');
    await press(root, 'Deactivate selected');
    expect(text(dialog(root))).toContain('Apply "Deactivate" to 2 selected items?');
    expect(text(dialog(root))).toContain('An administrator can reactivate the accounts.');
    expect(text(dialog(root))).toContain('Open invitation and reset links stop working.');
    await press(dialog(root), 'Deactivate');
    expect(deactivate.mock.calls.map(([id]) => id)).toEqual(
      before
        .filter(account => ['Carl Contact', 'Nina New'].includes(account.displayName ?? ''))
        .map(account => account.id),
    );
    expect(badge(root, 'Carl Contact')).toBe('Deactivated');
    expect(badge(root, 'Nina New')).toBe('Deactivated');
    expect(badge(root, 'Eda Editorial')).toBe('Active');
    expect(toasts()).toEqual(['2 deactivated.']);
    expect(root.querySelector('bx-list-report')).toBeNull();
    expect(document.activeElement).toBe(page);
    expect(text(root.querySelector('bx-list-toolbar .announcement'))).toContain('0 selected');
    expect(text(card(root, 'Carl Contact'))).toContain('Reactivate');
    const sentinel = find<HTMLInputElement>(card(root, 'Eda Editorial'), '.row-selection input');
    sentinel.focus();
    sentinel.click();
    await update();
    expect(document.activeElement).toBe(sentinel);
    await press(card(root, 'Eda Editorial'), 'Deactivate');
    const confirm = find<HTMLButtonElement>(dialog(root), 'footer bx-button:last-child button');
    confirm.focus();
    confirm.click();
    await update();
    expect(document.activeElement).not.toBe(page);
    expect(badge(root, 'Eda Editorial')).toBe('Deactivated');
  });
  it('leaves a person who has gone on to the tabs alone when the selected ones have been changed', async () => {
    const root = await open();
    const answer = new Subject<StaffAccount>();
    const deactivate = jest
      .spyOn(TestBed.inject(UsersAdminApi), 'deactivate')
      .mockReturnValueOnce(answer);
    await choose(root, 'Carl Contact');
    await press(root, 'Deactivate selected');
    await press(dialog(root), 'Deactivate');
    expect(deactivate).toHaveBeenCalledTimes(1);
    const next = find(root, '[role=tab]:last-child');
    tabTo(next);
    answer.error(new ApiError(409, {}));
    await update();
    expect(root.querySelector('bx-list-report')).not.toBeNull();
    expect(document.activeElement).toBe(next);
  });
  it('selects only the status-filtered visible rows and reports last_admin and already deactivated rows', async () => {
    const root = await open();
    const api = TestBed.inject(UsersAdminApi);
    const deactivate = jest.spyOn(api, 'deactivate');
    await tab(root, 'Active');
    find<HTMLInputElement>(root, 'bx-list-select-all input').click();
    await update();
    expect(text(root.querySelector('bx-list-toolbar .announcement'))).toContain('3 selected');
    await tab(root, 'All');
    expect(text(root.querySelector('bx-list-toolbar .announcement'))).toContain('0 selected');
    await choose(root, 'Ada Admin');
    await choose(root, 'Carl Contact');
    await choose(root, 'Dan Deactivated');
    await choose(root, 'Eda Editorial');
    deactivate.mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'last_admin' })));
    await press(root, 'Deactivate selected');
    await press(dialog(root), 'Deactivate');
    expect(deactivate).toHaveBeenCalledTimes(2);
    const result = text(root.querySelector('bx-list-report'));
    expect(result).toContain('1 deactivated');
    expect(result).toContain('3 skipped');
    expect(result).not.toContain('1 failed');
    expect(result).toContain('Ada Admin');
    expect(result).toContain('last active administrator');
    expect(result).toContain('Dan Deactivated');
  });
  it('clears consent on draft/profile/status/sort changes and suppresses old-account replies', async () => {
    holdClock();
    const root = await answered(open());
    const component = fixture.debugElement.query(By.directive(AdminUsers)).componentInstance as {
      searchDraft: { set(value: string): void };
      profile: { set(value: string): void };
      sortBy(value: string): void;
    };
    for (const change of [
      () => component.searchDraft.set('Carl'),
      () => component.profile.set('ROLE_CONTACT'),
      () => TestBed.inject(Router).navigateByUrl('/users?view=active&page=1&size=20'),
      () => component.sortBy('name'),
    ]) {
      await answered(choose(root, 'Carl Contact'));
      await answered(press(root, 'Deactivate selected'));
      await answered(Promise.resolve(change()));
      fixture.detectChanges();
      expect(root.querySelector('dialog[open]')).toBeNull();
      await jest.advanceTimersByTimeAsync(300);
      await answered(update());
      expect(text(root.querySelector('bx-list-toolbar .announcement'))).toContain('0 selected');
    }
    jest.useRealTimers();
    const pending = new Subject<StaffAccount>();
    const deactivate = jest
      .spyOn(TestBed.inject(UsersAdminApi), 'deactivate')
      .mockReturnValueOnce(pending);
    await choose(root, 'Carl Contact');
    await press(root, 'Deactivate selected');
    const submit = find<HTMLButtonElement>(dialog(root), 'footer bx-button:last-child button');
    submit.click();
    submit.click();
    fixture.detectChanges();
    const session = TestBed.inject(AdminSession);
    const old = await firstValueFrom(TestBed.inject(UsersAdminApi).list({ search: 'Carl' }));
    await session.update({ ...FAKE_ADMIN, id: 'another-actor' });
    const account = old[0];
    if (!account) throw new Error('Missing fixture');
    pending.next({ ...account, status: 'deactivated' });
    pending.complete();
    await update();
    expect(deactivate).toHaveBeenCalledTimes(1);
    expect(root.querySelector('bx-list-report')).toBeNull();
    expect(badge(root, 'Carl Contact')).toBe('Active');
  });
  it('drops selection and consent when the actor loses deactivation permission', async () => {
    const root = await open();
    await choose(root, 'Carl Contact');
    await press(root, 'Deactivate selected');
    await TestBed.inject(AdminSession).update({
      ...FAKE_ADMIN,
      permissions: FAKE_ADMIN.permissions.filter(permission => permission !== 'users.deactivate'),
    });
    await update();
    expect(root.querySelector('dialog[open]')).toBeNull();
    expect(text(root.querySelector('bx-list-toolbar .announcement'))).toBe('0 selected');
    await choose(root, 'Carl Contact');
    const actions = Array.from(root.querySelectorAll('bx-list-toolbar .action .text')).map(text);
    expect(actions).toEqual(['Move to trash']);
    expect(badge(root, 'Carl Contact')).toBe('Active');
  });
  it('finishes the run after language and own-profile updates without reloading the list', async () => {
    const root = await open();
    const api = TestBed.inject(UsersAdminApi);
    const accounts = await firstValueFrom(api.list());
    const account = accounts.find(item => item.displayName === 'Carl Contact');
    if (!account) throw new Error('Missing fixture');
    const pending = new Subject<StaffAccount>();
    const deactivate = jest.spyOn(api, 'deactivate').mockReturnValueOnce(pending);
    const list = jest.spyOn(api, 'list');
    await choose(root, 'Carl Contact');
    await choose(root, 'Nina New');
    await press(root, 'Deactivate selected');
    find<HTMLButtonElement>(dialog(root), 'footer bx-button:last-child button').click();
    await TestBed.inject(AdminLanguage).choose('fr');
    await TestBed.inject(AdminSession).update({ ...FAKE_ADMIN, displayName: 'Updated operator' });
    await TestBed.inject(AdminLanguage).choose('en');
    await update();
    expect(list).not.toHaveBeenCalled();
    pending.next({ ...account, status: 'deactivated' });
    pending.complete();
    await update();
    expect(deactivate).toHaveBeenCalledTimes(2);
    expect(toasts()).toEqual(['2 deactivated.']);
  });
  it.each([401, 403])(
    'stops after actor access loss %s and counts unattempted rows',
    async status => {
      const root = await open();
      const deactivate = jest
        .spyOn(TestBed.inject(UsersAdminApi), 'deactivate')
        .mockReturnValueOnce(throwError(() => new ApiError(status)));
      await choose(root, 'Carl Contact');
      await choose(root, 'Eda Editorial');
      await press(root, 'Deactivate selected');
      await press(dialog(root), 'Deactivate');
      expect(deactivate).toHaveBeenCalledTimes(1);
      const result = text(root.querySelector('bx-list-report'));
      expect(result).toContain('Nothing changed: ');
      expect(result).toContain('1 failed');
      expect(result).toContain('1 skipped');
      expect(result).toContain('Eda Editorial');
      expect(result).toContain('Not attempted');
    },
  );
  it('skips the operator without a request, names the reason and continues with the other rows', async () => {
    const root = await open();
    const accounts = await firstValueFrom(TestBed.inject(UsersAdminApi).list());
    const actor = accounts.find(account => account.id === FAKE_ADMIN.id);
    if (!actor) throw new Error('Missing actor');
    const other = accounts.find(account => account.displayName === 'Carl Contact');
    if (!other) throw new Error('Missing other account');
    const deactivate = jest.spyOn(TestBed.inject(UsersAdminApi), 'deactivate');
    await choose(root, 'Ada Admin');
    await choose(root, 'Carl Contact');
    await press(root, 'Deactivate selected');
    await press(dialog(root), 'Deactivate');
    expect(deactivate.mock.calls).toEqual([[other.id, { handleForbidden: true }]]);
    expect(TestBed.inject(AdminSession).me()?.id).toBe(actor.id);
    expect(badge(root, 'Ada Admin')).toBe('Active');
    expect(badge(root, 'Carl Contact')).toBe('Deactivated');
    const result = text(root.querySelector('bx-list-report'));
    expect(result).toContain('1 deactivated');
    expect(result).toContain('1 skipped');
    expect(result).toContain('Ada Admin');
    expect(result).toContain('Your own account: ask another administrator to change its access.');
  });
});

describe('Users shared paging', () => {
  it('keeps invitations made in the same millisecond distinct during page-only bulk trash', async () => {
    await open();
    const api = TestBed.inject(UsersAdminApi);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    const invited = [];
    for (let i = 0; i < 3; i++)
      invited.push(
        await firstValueFrom(
          api.invite({ email: `same-clock-${i}@example.invalid`, profiles: ['ROLE_CONTACT'] }),
        ),
      );
    clock.mockRestore();
    expect(new Set(invited.map(account => account.id)).size).toBe(3);
    for (const account of invited) await firstValueFrom(api.trash(account.id));
    expect(
      (await firstValueFrom(api.list({ status: 'trash' }))).map(account => account.email),
    ).toEqual(expect.arrayContaining(invited.map(account => account.email)));
  });

  it('returns to the last populated page after a selected last page is moved to trash', async () => {
    const root = await open();
    const api = TestBed.inject(UsersAdminApi);
    for (let i = 0; i < 35; i++)
      await firstValueFrom(
        api.invite({
          email: `bulk-page-${i}@example.invalid`,
          displayName: `Bulk ${i}`,
          profiles: ['ROLE_CONTACT'],
        }),
      );
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/users?page=3&size=20');
    await update();
    expect(root.querySelectorAll('bx-card')).toHaveLength(5);
    const victims = names(root);
    find<HTMLInputElement>(root, 'bx-list-select-all input').click();
    await update();
    await press(find(root, 'bx-list-toolbar .bulk'), 'Move to trash');
    const component = fixture.debugElement.query(By.directive(AdminUsers)).componentInstance as {
      changeSelected(): Promise<void>;
    };
    const change = jest.spyOn(component, 'changeSelected');
    await press(dialog(root), 'Move to trash');
    const completion = change.mock.results[0];
    if (completion?.type !== 'return') throw new Error('Bulk trash did not start');
    await completion.value;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(router.parseUrl(router.url).queryParams['page']).toBe('2');
    expect(root.querySelectorAll('bx-card')).toHaveLength(20);
    expect(root.querySelector('bx-pagination .range')?.textContent).toContain('21–40 of 40');
    expect(text(root.querySelector('bx-list-toolbar .announcement'))).toContain('0 selected');
    const remaining = await firstValueFrom(api.list());
    expect(
      remaining.filter(account => victims.includes(account.displayName ?? account.email)),
    ).toEqual([]);
  });

  it('resizes from page two, clears selection, restores URL size before the per-account preference', async () => {
    const root = await open();
    const api = TestBed.inject(UsersAdminApi);
    for (let i = 0; i < 35; i++)
      await firstValueFrom(
        api.invite({
          email: `page-${i}@example.invalid`,
          displayName: `Page ${i}`,
          profiles: ['ROLE_CONTACT'],
        }),
      );
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/users?page=2&size=20');
    await update();
    expect(root.querySelectorAll('bx-card')).toHaveLength(20);
    expect(root.querySelector('bx-pagination .range')?.textContent).toContain('21–40 of 45');
    find<HTMLInputElement>(root, 'bx-card .row-selection input').click();
    await update();
    expect(text(root.querySelector('bx-list-toolbar .announcement'))).toContain('1 selected');
    const control = find<HTMLSelectElement>(root, 'bx-pagination select');
    control.value = '25';
    control.dispatchEvent(new Event('change'));
    await update();
    expect(router.parseUrl(router.url).queryParams).toEqual({ page: '1', size: '25' });
    expect(root.querySelectorAll('bx-card')).toHaveLength(25);
    expect(text(root.querySelector('bx-list-toolbar .announcement'))).toContain('0 selected');
    expect(localStorage.getItem(`bx_admin_list_page_size:users:${FAKE_ADMIN.id}`)).toBe('25');
    await router.navigateByUrl('/users?page=2&size=20');
    await update();
    expect(find<HTMLSelectElement>(root, 'bx-pagination select').value).toBe('20');
    await router.navigateByUrl('/users');
    await update();
    expect(find<HTMLSelectElement>(root, 'bx-pagination select').value).toBe('25');
    await TestBed.inject(AdminSession).update({ ...FAKE_ADMIN, id: 'another-account' });
    await router.navigateByUrl('/users');
    await update();
    expect(find<HTMLSelectElement>(root, 'bx-pagination select').value).toBe('20');
  });
});
