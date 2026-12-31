import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthApi } from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage } from '@basic/features/admin-language';
import { of } from 'rxjs';

import { confirmLeave, type LeaveConfirmation } from './leave-guard';

const canLeave = jest.fn<boolean, [string?]>();

@Component({ template: '' })
class DirtyPage implements LeaveConfirmation {
  public canLeave(nextUrl?: string): boolean {
    return canLeave(nextUrl);
  }
}

@Component({ template: '' })
class Other {}

async function openDirty(): Promise<Router> {
  canLeave.mockReset().mockReturnValue(false);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'operator', component: DirtyPage, canDeactivate: [confirmLeave] },
        { path: 'login', component: Other },
        { path: 'forbidden', component: Other },
        { path: 'settings', component: Other },
      ]),
      { provide: AuthApi, useValue: { me: () => of(FAKE_ADMIN) } },
      {
        provide: AdminLanguage,
        useValue: { follow: () => Promise.resolve(), followAccount: () => Promise.resolve() },
      },
    ],
  });
  await TestBed.inject(AdminSession).load();
  await RouterTestingHarness.create('/operator');

  return TestBed.inject(Router);
}

describe('confirmLeave', () => {
  it('asks a page with unsaved changes before another admin page opens', async () => {
    const router = await openDirty();

    await router.navigateByUrl('/settings');

    expect(canLeave).toHaveBeenCalledTimes(1);
    expect(canLeave).toHaveBeenCalledWith('/settings');
    expect(router.url).toBe('/operator');
  });

  it('lets sign-out through without asking: the session is cleared, then /login opens', async () => {
    const router = await openDirty();

    TestBed.inject(AdminSession).clear();
    await router.navigate(['/login'], { queryParams: { notice: 'signedOut' } });

    expect(canLeave).not.toHaveBeenCalled();
    expect(router.url).toBe('/login?notice=signedOut');
  });

  it('lets the 401 redirect to sign-in through without asking', async () => {
    const router = await openDirty();

    TestBed.inject(AdminSession).clear();
    await router.navigate(['/login'], { queryParams: { notice: 'ended', returnTo: '/operator' } });

    expect(canLeave).not.toHaveBeenCalled();
    expect(router.url).toBe('/login?notice=ended&returnTo=%2Foperator');
  });

  it('lets the 403 notice through without asking, with the session still there', async () => {
    const router = await openDirty();

    expect(await router.navigate(['/forbidden'], { skipLocationChange: true })).toBe(true);
    expect(canLeave).not.toHaveBeenCalled();
  });
});
