import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { type CanMatchFn, provideRouter, Router } from '@angular/router';
import { LoadFailure } from '@basic/features/load-failure';
import { SUPPORTED_LOCALES } from '@basic/i18n';

import { provideCoreTexts, useLanguage } from '../../../../libs/core/testing/texts';

import { routes } from './app.routes';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-load-failure-home',
  template: '',
})
class Home {}

it('starts loading on match without blocking and renders recovery if the import fails', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const attempt = jest.fn(() => {
    throw new Error('offline for canary@example.invalid');
  });
  jest.doMock('@basic/contexts/accounts/admin/auth/login', attempt);
  try {
    const login = routes.find(route => route.path === 'login');
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideCoreTexts()] });
    const prepare = login?.canMatch?.[0] as CanMatchFn;
    expect(attempt).not.toHaveBeenCalled();
    const snapshot = TestBed.inject(Router).routerState.snapshot.root;
    expect(prepare(login ?? {}, [], snapshot)).toBe(true);
    await Promise.resolve();
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(await login?.loadComponent?.()).toBe(LoadFailure);
    await useLanguage();
    const fixture = TestBed.createComponent(LoadFailure);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('main [role="alert"] h1')?.textContent).toContain('could not load');
    expect(root.querySelector('button')?.textContent).toBe('Reload page');
    const title = TestBed.inject(Title);
    for (const locale of SUPPORTED_LOCALES) {
      await useLanguage(locale);
      fixture.detectChanges();
      expect(title.getTitle()).toBe(root.querySelector('main h1')?.textContent);
      expect(title.getTitle()).not.toBe('loadFailure.message');
    }
    expect(log.mock.calls).toEqual([['Admin authentication page module failed to load.']]);
  } finally {
    log.mockRestore();
    jest.dontMock('@basic/contexts/accounts/admin/auth/login');
  }
});

it('rethrows missing chunks from lazy auth routes after navigation', async () => {
  const missing = new TypeError(
    'Failed to fetch dynamically imported module: https://example.test/chunk-auth.js',
  );
  const targets = [
    ['login', '@basic/contexts/accounts/admin/auth/login'],
    ['forgot-password', '@basic/contexts/accounts/admin/auth/forgot-password'],
    ['email', '@basic/contexts/accounts/admin/auth/email-confirm'],
    ['reset-password', '@basic/contexts/accounts/admin/auth/set-password'],
  ] as const;

  for (const [, specifier] of targets) {
    jest.doMock(specifier, () => {
      throw missing;
    });
  }
  try {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'home', component: Home }])],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/home');
    expect(router.navigated).toBe(true);

    const login = routes.find(route => route.path === 'login');
    const prepare = login?.canMatch?.[0] as CanMatchFn;
    const snapshot = router.routerState.snapshot.root;

    expect(TestBed.runInInjectionContext(() => prepare(login ?? {}, [], snapshot))).toBe(true);
    await Promise.resolve();

    for (const [path] of targets) {
      const route = routes.find(candidate => candidate.path === path);
      await expect(
        TestBed.runInInjectionContext(() => Promise.resolve(route?.loadComponent?.())),
      ).rejects.toBe(missing);
    }
  } finally {
    for (const [, specifier] of targets) {
      jest.dontMock(specifier);
    }
  }
});

it('returns LoadFailure for missing chunks on the first navigation', async () => {
  const missing = new TypeError(
    'Failed to fetch dynamically imported module: https://example.test/chunk-auth.js',
  );
  const targets = [
    ['login', '@basic/contexts/accounts/admin/auth/login'],
    ['forgot-password', '@basic/contexts/accounts/admin/auth/forgot-password'],
    ['email', '@basic/contexts/accounts/admin/auth/email-confirm'],
    ['reset-password', '@basic/contexts/accounts/admin/auth/set-password'],
  ] as const;

  for (const [, specifier] of targets) {
    jest.doMock(specifier, () => {
      throw missing;
    });
  }
  try {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const router = TestBed.inject(Router);
    expect(router.navigated).toBe(false);

    for (const [path] of targets) {
      const route = routes.find(candidate => candidate.path === path);
      await expect(
        TestBed.runInInjectionContext(() => Promise.resolve(route?.loadComponent?.())),
      ).resolves.toBe(LoadFailure);
    }
  } finally {
    for (const [, specifier] of targets) {
      jest.dontMock(specifier);
    }
  }
});
