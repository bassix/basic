import { computed, RESPONSE_INIT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { defer, firstValueFrom, type Observable, of, Subject, throwError } from 'rxjs';

import { SiteApi } from '../contexts/website/api/site';

import { ModuleState } from './module-state';
import { publicModuleActive, PublicModuleState } from './public-module-state';
import { UNAVAILABLE_RETRY_AFTER_SECONDS } from './unavailable';

async function match(module: string): Promise<boolean> {
  const guard = publicModuleActive(module);
  return firstValueFrom(
    TestBed.runInInjectionContext(() =>
      guard({}, [], TestBed.inject(Router).routerState.snapshot.root),
    ) as Observable<boolean>,
  );
}

it('fails closed without an admin snapshot and updates reactive readers when it changes or clears', () => {
  const modules = TestBed.inject(ModuleState);
  const contact = computed(() => modules.active('contact'));

  expect([modules.active(undefined), contact()]).toEqual([true, false]);
  modules.adopt(['contact']);
  expect([contact(), modules.active('newsletter')]).toEqual([true, false]);
  modules.adopt([]);
  expect(contact()).toBe(false);
  modules.adopt(['contact']);
  modules.adopt(undefined);
  expect(contact()).toBe(false);
  modules.adopt(['contact']);
  modules.adopt(null);
  expect(contact()).toBe(false);
});

it('keeps the public snapshot independent of admin session changes', () => {
  const get = jest.fn(() => of({ modules: ['newsletter'] }));
  TestBed.configureTestingModule({ providers: [{ provide: SiteApi, useValue: { get } }] });
  const admin = TestBed.inject(ModuleState);
  admin.adopt(['contact']);
  expect(get).not.toHaveBeenCalled();

  const received: boolean[] = [];
  const publicModules = TestBed.inject(PublicModuleState);
  publicModules.publicActive('newsletter').subscribe(active => received.push(active));
  admin.adopt(null);
  publicModules.publicActive('newsletter').subscribe(active => received.push(active));

  expect(received).toEqual([true, true]);
  expect(admin.active('newsletter')).toBe(false);
  expect(get).toHaveBeenCalledTimes(1);
});

it('marks the server response 503 and lets the route match when site settings fail', async () => {
  const response: ResponseInit = {};
  TestBed.configureTestingModule({
    providers: [
      { provide: RESPONSE_INIT, useValue: response },
      { provide: SiteApi, useValue: { get: () => throwError(() => new Error('unavailable')) } },
    ],
  });

  expect(await match('contact')).toBe(true);
  expect(response.status).toBe(503);
  const headers = new Headers(response.headers);
  expect(headers.get('Retry-After')).toBe(String(UNAVAILABLE_RETRY_AFTER_SECONDS));
  expect(headers.get('Cache-Control')).toBe('no-store');
});

it('marks the server response 404 and rejects the route when the module is off', async () => {
  const response: ResponseInit = {};
  TestBed.configureTestingModule({
    providers: [
      { provide: RESPONSE_INIT, useValue: response },
      { provide: SiteApi, useValue: { get: () => of({ modules: ['newsletter'] }) } },
    ],
  });

  expect(await match('contact')).toBe(false);
  expect(response.status).toBe(404);
  const headers = new Headers(response.headers);
  expect(headers.get('Cache-Control')).toBe('private, no-store');
  expect(headers.get('Retry-After')).toBeNull();
});

it('matches an active module on the server with private no-store and no status override', async () => {
  const response: ResponseInit = {};
  TestBed.configureTestingModule({
    providers: [
      { provide: RESPONSE_INIT, useValue: response },
      { provide: SiteApi, useValue: { get: () => of({ modules: ['contact'] }) } },
    ],
  });

  expect(await match('contact')).toBe(true);
  expect(response.status).toBeUndefined();
  const headers = new Headers(response.headers);
  expect(headers.get('Cache-Control')).toBe('private, no-store');
  expect(headers.get('Retry-After')).toBeNull();
});

it.each([
  ['active', () => of({ modules: ['contact'] }), true],
  ['off', () => of({ modules: [] }), false],
  ['unknown', () => throwError(() => new Error('unavailable')), true],
] as const)('guards a module without a response object when %s', async (state, get, matched) => {
  TestBed.configureTestingModule({ providers: [{ provide: SiteApi, useValue: { get } }] });

  expect(await firstValueFrom(TestBed.inject(PublicModuleState).publicState('contact'))).toBe(
    state,
  );
  expect(await match('contact')).toBe(matched);
});

it('shares one settings request across concurrent readers on failure', async () => {
  const response = new Subject<{ modules?: string[] }>();
  const fetch = jest.fn(() => response.asObservable());
  const get = jest.fn(() => defer(fetch));
  TestBed.configureTestingModule({ providers: [{ provide: SiteApi, useValue: { get } }] });
  const publicModules = TestBed.inject(PublicModuleState);

  const readers = Promise.all([
    firstValueFrom(publicModules.publicState('contact')),
    firstValueFrom(publicModules.publicActive('contact')),
    firstValueFrom(publicModules.publicState('customers')),
  ]);
  response.error(new Error('unavailable'));

  expect(await readers).toEqual(['unknown', false, 'unknown']);
  expect(get).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('asks again after a failure even with a staying reader and caches the recovered answer', async () => {
  const first = new Subject<{ modules: string[] }>();
  const fetch = jest.fn((): Observable<{ modules: string[] }> => of({ modules: ['contact'] }));
  fetch.mockReturnValueOnce(first.asObservable());
  const get = jest.fn(() => defer(fetch));
  const response: ResponseInit = {};
  TestBed.configureTestingModule({
    providers: [
      { provide: RESPONSE_INIT, useValue: response },
      { provide: SiteApi, useValue: { get } },
    ],
  });
  const publicModules = TestBed.inject(PublicModuleState);

  const failed: string[] = [];
  publicModules.publicState('contact').subscribe(state => failed.push(state));
  first.error(new Error('unavailable'));
  expect(failed).toEqual(['unknown']);

  expect(await match('contact')).toBe(true);
  expect(response.status).toBeUndefined();
  const headers = new Headers(response.headers);
  expect(headers.get('Cache-Control')).toBe('private, no-store');
  expect(headers.get('Retry-After')).toBeNull();

  const recovered: string[] = [];
  publicModules.publicState('contact').subscribe(state => recovered.push(state));
  expect(recovered).toEqual(['active']);
  expect(await match('contact')).toBe(true);
  expect(get).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps a successful answer shared across staying readers and guards without another request', async () => {
  const fetch = jest.fn((): Observable<{ modules: string[] }> => of({ modules: ['contact'] }));
  const get = jest.fn(() => defer(fetch));
  TestBed.configureTestingModule({ providers: [{ provide: SiteApi, useValue: { get } }] });
  const publicModules = TestBed.inject(PublicModuleState);

  const states: string[] = [];
  publicModules.publicState('contact').subscribe(state => states.push(state));
  publicModules.publicState('contact').subscribe(state => states.push(state));
  expect(await match('contact')).toBe(true);

  expect(states).toEqual(['active', 'active']);
  expect(get).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(1);
});
