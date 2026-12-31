import { DOCUMENT } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';

import { type AdminHintId, AdminHints } from './admin-hints';

describe('AdminHints', () => {
  const account = signal<{ id: string } | null>({ id: 'A' });
  const key = 'bx_admin_hints:A';
  const storage = (): Storage => {
    const store = TestBed.inject(DOCUMENT).defaultView?.localStorage;
    if (!store) throw new Error('Missing test storage');
    return store;
  };

  beforeEach(() => {
    account.set({ id: 'A' });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AdminSession, useValue: { me: account } },
      ],
    });
    storage().clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.inject(HttpTestingController).verify();
  });

  it('isolates accounts and never sends a request when opening or closing', () => {
    const hints = TestBed.inject(AdminHints);
    hints.open('pages.help');
    expect(storage().getItem(key)).toBe('["pages.help"]');
    account.set({ id: 'B' });
    expect(hints.opened('pages.help')).toBe(false);
    hints.open('mail.accepted');
    account.set({ id: 'A' });
    expect(hints.opened('pages.help')).toBe(true);
    expect(hints.opened('mail.accepted')).toBe(false);
    hints.close('pages.help');
    expect(hints.opened('pages.help')).toBe(false);
    expect(storage().getItem(key)).toBe('[]');
    TestBed.inject(HttpTestingController).expectNone(() => true);
  });

  it('persists block examples only for the current account without making a request', () => {
    const hints = TestBed.inject(AdminHints);
    expect(hints.opened('content.block-examples')).toBe(false);
    hints.open('content.block-examples');
    expect(storage().getItem(key)).toBe('["content.block-examples"]');
    account.set({ id: 'B' });
    expect(hints.opened('content.block-examples')).toBe(false);
    account.set({ id: 'A' });
    expect(hints.opened('content.block-examples')).toBe(true);
    hints.close('content.block-examples');
    expect(storage().getItem(key)).toBe('[]');
    TestBed.inject(HttpTestingController).expectNone(() => true);
  });

  it('drops unknown stored ids and refuses to store current states or failures', () => {
    storage().setItem(key, '["pages.help","validation","security",null,42,"job.progress"]');
    const hints = TestBed.inject(AdminHints);
    expect(hints.opened('pages.help')).toBe(true);
    for (const id of [
      'validation',
      'security',
      'failure',
      'publication',
      'blocked',
      'job.progress',
    ]) {
      hints.open(id as AdminHintId);
      expect(hints.opened(id as AdminHintId)).toBe(false);
    }
    hints.open('mail.accepted');
    expect(JSON.parse(storage().getItem(key) ?? '')).toEqual(['pages.help', 'mail.accepted']);
  });

  it('uses memory without reading or writing storage when nobody is signed in', () => {
    account.set(null);
    const get = jest.spyOn(Storage.prototype, 'getItem');
    const set = jest.spyOn(Storage.prototype, 'setItem');
    const hints = TestBed.inject(AdminHints);
    expect(hints.opened('pages.help')).toBe(false);
    hints.open('pages.help');
    expect(hints.opened('pages.help')).toBe(true);
    expect(get).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });

  it('keeps the open state in memory if writing storage fails', () => {
    const hints = TestBed.inject(AdminHints);
    expect(hints.opened('pages.help')).toBe(false);
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Blocked');
    });
    hints.open('pages.help');
    hints.open('mail.accepted');
    expect(hints.opened('pages.help')).toBe(true);
    expect(hints.opened('mail.accepted')).toBe(true);
    expect(set).toHaveBeenCalledTimes(1);
  });
});
