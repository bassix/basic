import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ApiError } from '@basic/api';
import { RefusalNotice, ToastService } from '@basic/components';

import { AdminSaveFailure } from '../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { find, plainText, settleAlerts } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { AdminSaveRecovery } from './admin-save-recovery';

async function render() {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage('en');
  const failure = TestBed.runInInjectionContext(() => new AdminSaveFailure());
  const fixture = TestBed.createComponent(AdminSaveRecovery);
  fixture.componentRef.setInput('failure', failure);
  await settle(fixture);
  return { fixture, failure, root: fixture.nativeElement as HTMLElement };
}

it.each(['retry', 'reload'] as const)(
  'presents the unknown outcome without request data and only runs explicit %s',
  async action => {
    const { fixture, failure, root } = await render();
    const retry = jest.fn();
    const reload = jest.fn();
    expect(failure.capture(new ApiError(422), retry, reload)).toBe(false);
    expect(failure.unknown()).toBe(false);
    expect(failure.capture(new ApiError(0, { code: 'mutation_timeout' }), retry, reload)).toBe(
      true,
    );
    await settle(fixture);
    expect(root.querySelector('bx-alert')?.textContent).toContain('The save outcome is unknown.');
    expect(root.textContent).toContain('No response arrived in time. Your edits are still here.');
    expect(root.textContent).toContain('Reloading replaces your draft.');
    expect(retry).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('button')];
    expect(buttons.map(button => button.textContent?.trim())).toEqual([
      'Retry save',
      'Reload saved details',
    ]);
    expect(buttons.every(button => !button.disabled)).toBe(true);
    buttons[action === 'retry' ? 0 : 1]?.click();
    await settle(fixture);
    expect(retry).toHaveBeenCalledTimes(action === 'retry' ? 1 : 0);
    expect(reload).toHaveBeenCalledTimes(action === 'reload' ? 1 : 0);
    expect(failure.unknown()).toBe(false);
    expect(root.querySelector('bx-alert')).toBeNull();
    expect(root.classList.contains('shown')).toBe(false);
  },
);

it('keeps recovery local to the editor and releases its callbacks on destruction', async () => {
  const { failure } = await render();
  const other = TestBed.runInInjectionContext(() => new AdminSaveFailure());
  const retry = jest.fn();
  const reload = jest.fn();
  failure.capture(new ApiError(0, { code: 'mutation_timeout' }), retry, reload);
  expect(other.unknown()).toBe(false);
  TestBed.resetTestingModule();
  expect(failure.unknown()).toBe(false);
  failure.capture(new ApiError(0, { code: 'mutation_timeout' }), retry, reload);
  expect(failure.unknown()).toBe(false);
  failure.retry();
  failure.reload();
  expect(retry).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
});

@Component({
  imports: [AdminSaveRecovery],
  template: `<dialog [attr.open]="open() ? '' : null">
    <bx-admin-save-recovery [failure]="failure" />
  </dialog>`,
})
class Form {
  public readonly open = signal(false);
  public readonly failure = new AdminSaveFailure();
}

it('leaves a known cause to the notice of the page and names it itself in an open dialog', async () => {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage('en');
  const fixture = TestBed.createComponent(Form);
  const root = fixture.nativeElement as HTMLElement;
  document.body.append(root);
  const { failure, open } = fixture.componentInstance;
  const toasts = TestBed.inject(ToastService);
  const cause = 'media.error.storageBusy';
  const refused = new ApiError(503, { code: 'storage_busy', explanation: cause });
  TestBed.inject(RefusalNotice).show(cause, '/api/admin/pages/1');

  await settle(fixture);
  expect(failure.capture(refused, jest.fn())).toBe(true);
  await settle(fixture);
  expect(root.textContent?.trim()).toBe('');
  expect(toasts.toasts()).toHaveLength(1);

  open.set(true);
  await settle(fixture);
  expect(failure.capture(refused, jest.fn())).toBe(true);
  await settle(fixture);
  expect(plainText(find(root, 'bx-alert'))).toContain('The site is being backed up');
  expect(root.querySelector('button')).toBeNull();
  expect(toasts.toasts()).toEqual([]);

  failure.clear();
  await settle(fixture);
  expect(root.textContent?.trim()).toBe('');
  root.remove();
});

it('shows how long to wait after a rate limit, without an offer to send at once, until the next save', async () => {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage('en');
  const fixture = TestBed.createComponent(Form);
  const root = fixture.nativeElement as HTMLElement;
  fixture.componentInstance.failure.capture(new ApiError(429, { retryAfter: 125 }), jest.fn());
  await settle(fixture);
  await settleAlerts(fixture);
  expect(Array.from(root.querySelectorAll('bx-alert .text'), plainText)).toEqual([
    'Please try again in 2 minutes, 5 seconds.',
  ]);
  expect(find(root, 'bx-admin-save-recovery').classList).toContain('shown');
  expect(root.querySelector('button')).toBeNull();
  fixture.componentInstance.failure.clear();
  await settle(fixture);
  expect(find(root, 'bx-admin-save-recovery').classList).not.toContain('shown');
  expect(root.querySelector('bx-alert')).toBeNull();
});
