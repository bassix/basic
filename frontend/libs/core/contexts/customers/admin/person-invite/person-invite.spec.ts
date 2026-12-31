import { TestBed } from '@angular/core/testing';
import { ApiError } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { PeopleApi, type PersonRevision } from '@basic/contexts/customers/api';
import { AdminPageLabel } from '@basic/features/admin-layout/admin-page-label';
import { type Observable, Subject, throwError } from 'rxjs';

import { find } from '../../../../testing/dom';
import { button, fakePerson, personTesting, quiet, rounds, type } from '../person-testing';

type Harness = Awaited<ReturnType<typeof personTesting>>;
/** What staff do with an account on the page of a customer: the state it needs, the call and both buttons. */
interface Operation {
  readonly name: string;
  readonly account: 'invited' | 'active' | 'deactivated' | null;
  readonly call: 'inviteExisting' | 'act' | 'endSessions';
  readonly action: string;
  readonly confirm: string;
  readonly done: string;
}
const INVITE: Operation = {
  name: 'the first invitation',
  account: null,
  call: 'inviteExisting',
  action: 'Invite to an account',
  confirm: 'Send invitation',
  done: 'Ada has been invited.',
};
const INVITE_AGAIN: Operation = {
  name: 'the invitation again',
  account: 'invited',
  call: 'act',
  action: 'Invite again',
  confirm: 'Invite again',
  done: 'A new invitation to Ada is on its way.',
};
const DEACTIVATE: Operation = {
  name: 'a deactivation',
  account: 'active',
  call: 'act',
  action: 'Deactivate',
  confirm: 'Deactivate',
  done: 'Ada has been deactivated.',
};
const REACTIVATE: Operation = {
  name: 'a reactivation',
  account: 'deactivated',
  call: 'act',
  action: 'Reactivate',
  confirm: 'Reactivate',
  done: 'Ada has been reactivated.',
};
const END_SESSIONS: Operation = {
  name: 'the end of all sessions',
  account: 'active',
  call: 'endSessions',
  action: 'End all sessions',
  confirm: 'End all sessions',
  done: 'All sessions of Ada have ended.',
};
const OPERATIONS = [INVITE, INVITE_AGAIN, DEACTIVATE, REACTIVATE, END_SESSIONS];
const cases = OPERATIONS.map(operation => [operation.name, operation] as const);

const lastToast = (): { message: string; kind: string } | undefined => {
  const toast = TestBed.inject(ToastService).toasts().at(-1);
  return toast && { message: toast.message, kind: toast.kind };
};
const answered = (call: Operation['call'], answer: Observable<unknown>): jest.SpyInstance =>
  jest.spyOn(TestBed.inject(PeopleApi), call).mockReturnValue(answer as never);

describe('what staff do with the account of a customer', () => {
  let harness: Harness;
  let root: HTMLElement;

  beforeEach(async () => {
    harness = await personTesting();
    root = harness.fixture.nativeElement as HTMLElement;
  });

  /** Opens the page of a customer and asks the question of the operation. */
  async function ask({ account, action }: Operation, email = 'ada@example.invalid') {
    // Without an account staff entered the details, so the invitation asks what the customer may see of them.
    const person = await fakePerson(email, {
      ...(account && { account }),
      firstName: 'Ada',
    });
    await harness.navigateByUrl('/customers/' + person.id);
    await quiet(harness);
    button(find(root, '.actions'), action).click();
    await quiet(harness);
    return { person, dialog: find<HTMLDialogElement>(root, 'dialog[open]') };
  }

  it.each(cases)('%s cannot be dismissed while it runs', async (_, operation) => {
    const { dialog } = await ask(operation);
    const answer = new Subject<PersonRevision>();
    answered(operation.call, answer);
    button(dialog, operation.confirm).click();
    await quiet(harness);
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    // The second Escape: the browser closes without asking.
    dialog.close();
    await quiet(harness);
    expect(dialog.hasAttribute('open')).toBe(true);
    const boxes = [...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.every(box => box.disabled)).toBe(true);
    expect(boxes).toHaveLength(operation === INVITE || operation === REACTIVATE ? 1 : 0);

    answer.complete();
    await quiet(harness);
  });

  it.each(cases)(
    '%s reports to the person who asked and leaves the next customer alone',
    async (_, operation) => {
      const { dialog } = await ask(operation);
      const next = await fakePerson('bea@example.invalid', { account: 'active', firstName: 'Bea' });
      const answer = new Subject<PersonRevision>();
      const call = answered(operation.call, answer);
      button(dialog, operation.confirm).click();
      await rounds(harness);
      await harness.navigateByUrl('/customers/' + next.id);
      await quiet(harness);
      expect(root.querySelector('dialog[open]')).toBeNull();
      const read = jest.spyOn(TestBed.inject(PeopleApi), 'one');

      answer.next({ id: next.id, version: 2 });
      answer.complete();
      await quiet(harness);
      expect(call).toHaveBeenCalledTimes(1);
      expect(TestBed.inject(AdminPageLabel).value()).toBe('Bea');
      expect(read).not.toHaveBeenCalled();
      expect(lastToast()).toEqual({ message: operation.done, kind: 'success' });
    },
  );

  it.each(cases)('%s that is refused late names the customer', async (_, operation) => {
    const { dialog } = await ask(operation);
    const answer = new Subject<PersonRevision>();
    answered(operation.call, answer);
    button(dialog, operation.confirm).click();
    await rounds(harness);
    await harness.navigateByUrl('/customers');
    await quiet(harness);

    answer.error(new ApiError(409, { code: 'state_conflict' }));
    await quiet(harness);
    expect(lastToast()).toEqual({
      message: 'Ada: This customer has changed. Reload before continuing.',
      kind: 'error',
    });
  });

  it('names the time to wait also when the page is gone', async () => {
    const { dialog } = await ask(INVITE_AGAIN);
    const answer = new Subject<PersonRevision>();
    answered('act', answer);
    button(dialog, 'Invite again').click();
    await rounds(harness);
    await harness.navigateByUrl('/customers');
    await quiet(harness);
    answer.error(
      new ApiError(429, {
        code: 'rate_limited',
        retryAfter: 300,
        violations: [{ field: 'mail', code: 'recent' }],
      }),
    );
    await quiet(harness);
    expect(lastToast()?.message).toContain('Ada: The last invitation to this customer was sent');
    expect(lastToast()?.message).toMatch(
      /You can send the next one from \d\d:\d\d \(in 5 minutes\). The link in the first mail is still valid./,
    );
  });

  it.each([
    ['nobody knows what became of it', new ApiError(0), 'Result unknown.', true],
    ['the customer is gone', new ApiError(404), 'This customer is no longer available.', true],
    [
      'the mail queue is full',
      new ApiError(429, { code: 'rate_limited', retryAfter: 60 }),
      'The mail queue is full. Try again in a few minutes.',
      false,
    ],
  ])('says it when %s, and repeats only what can be repeated', async (_, error, text, reload) => {
    for (const operation of [INVITE, INVITE_AGAIN]) {
      const { dialog } = await ask(operation, operation.call.toLowerCase() + '@example.invalid');
      const call = answered(
        operation.call,
        throwError(() => error),
      );
      button(dialog, operation.confirm).click();
      await quiet(harness);
      await new Promise(resolve => setTimeout(resolve, 10));
      const alert = find(dialog, '[role="alert"]');
      expect(alert.textContent).toContain(text);
      // Only a repeat invitation uses AccountConfirm. The first invitation focuses its own alert.
      const target = operation === INVITE_AGAIN && reload ? button(dialog, 'Reload') : alert;
      expect(document.activeElement).toBe(target);
      const labels = [...dialog.querySelectorAll('button')].map(entry => entry.textContent.trim());
      expect(labels.includes('Reload')).toBe(reload);
      expect(labels.includes(operation.confirm)).toBe(!reload);
      button(dialog, 'Cancel').click();
      await quiet(harness);
      expect(call).toHaveBeenCalledTimes(1);
      call.mockRestore();
    }
  });

  it('asks about a corrected address that is not saved before it invites again', async () => {
    const person = await fakePerson('wrnog@example.invalid', { account: 'invited' });
    await harness.navigateByUrl('/customers/' + person.id);
    await quiet(harness);
    const invite = jest.spyOn(TestBed.inject(PeopleApi), 'act');
    const email = 'form input[type="email"]';
    type(root, email, 'wrong@example.invalid');
    await quiet(harness);
    button(find(root, '.actions'), 'Invite again').click();
    await quiet(harness);
    expect(find(root, 'dialog[open]').textContent).toContain('Discard unsaved changes?');
    expect(find(root, 'dialog[open]').textContent).not.toContain('wrnog@example.invalid');
    button(find(root, 'dialog[open]'), 'Keep editing').click();
    await quiet(harness);
    expect(root.querySelector('dialog[open]')).toBeNull();
    expect(invite).not.toHaveBeenCalled();

    // Saved first, the question names the corrected address and the mail goes there.
    button(find(root, 'form'), 'Save changes').click();
    await quiet(harness);
    button(find(root, '.actions'), 'Invite again').click();
    await quiet(harness);
    const dialog = find(root, 'dialog[open]');
    expect(dialog.textContent).toContain('wrong@example.invalid');
    button(dialog, 'Invite again').click();
    await quiet(harness);
    expect(invite).toHaveBeenCalledTimes(1);
    expect(invite.mock.lastCall?.[0]).toMatchObject({ version: 2 });
  });

  it.each([
    ['customers.invite', INVITE],
    ['customers.write', END_SESSIONS],
  ])('closes the question when the right %s is gone', async (right, operation) => {
    await ask(operation);
    const session = TestBed.inject(AdminSession);
    const me = session.me();
    if (!me) throw new Error('no session');
    const permissions = me.permissions.filter(permission => permission !== right);
    await session.update({ ...me, permissions });
    await quiet(harness);
    expect(root.querySelector('dialog[open]')).toBeNull();
  });

  it('keeps the list as it is when an invitation is answered after the filter changed', async () => {
    await fakePerson('ada@example.invalid', { firstName: 'Ada' });
    await harness.navigateByUrl('/customers?view=guest');
    await quiet(harness);
    const answer = new Subject<PersonRevision>();
    answered('inviteExisting', answer);
    find(root, 'bx-table tbody bx-menu-button button').click();
    await quiet(harness);
    button(find(root, 'bx-table tbody'), 'Invite to an account').click();
    await quiet(harness);
    button(find(root, 'dialog[open]'), 'Send invitation').click();
    await rounds(harness);
    await harness.navigateByUrl('/customers?view=all');
    await quiet(harness);
    expect(root.querySelector('dialog[open]')).toBeNull();

    const outside = document.body.appendChild(document.createElement('button'));
    outside.focus();
    const list = jest.spyOn(TestBed.inject(PeopleApi), 'page');
    answer.next({ id: 'any', version: 2 });
    answer.complete();
    await quiet(harness);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(lastToast()).toEqual({ message: INVITE.done, kind: 'success' });
    expect(list).toHaveBeenCalled();
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });
});
