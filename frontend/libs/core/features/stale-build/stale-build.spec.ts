import { APP_BASE_HREF, DOCUMENT, Location } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  NavigationSkipped,
  NavigationStart,
  provideRouter,
  Router,
  withNavigationErrorHandler,
} from '@angular/router';

import { isMissingChunk, openInNewBuild, PageLoader, StaleBuild } from './stale-build';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-stale-build-home',
  template: '',
})
class Home {}

type FetchImpl = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const CHROMIUM_ERROR =
  'Failed to fetch dynamically imported module: https://example.test/chunk-abc.js';
const FIREFOX_ERROR =
  'error loading dynamically imported module: https://example.test/chunk-abc.js';
const SAFARI_ERROR = 'Importing a module script failed.';

let restoreFetch: (() => void) | undefined;

function missingChunk(): Promise<never> {
  return Promise.reject(new TypeError(CHROMIUM_ERROR));
}

function response(status: number): Response {
  return { status } as Response;
}

function installFetch(impl: FetchImpl) {
  const view = TestBed.inject(DOCUMENT).defaultView;

  if (view === null) {
    throw new Error('Expected a browser view in jsdom.');
  }

  const previous = Object.getOwnPropertyDescriptor(view, 'fetch');
  const mock = jest.fn(impl);

  Object.defineProperty(view, 'fetch', {
    configurable: true,
    writable: true,
    value: mock,
  });
  restoreFetch = () => {
    if (previous === undefined) {
      delete (view as { fetch?: unknown }).fetch;
    } else {
      Object.defineProperty(view, 'fetch', previous);
    }
  };

  return mock;
}

function setup(
  load: () => Promise<never>,
  fetchImpl: FetchImpl = () => Promise.resolve(response(200)),
  baseHref = '/admin/',
  slow: () => Promise<typeof Home> = () => Promise.resolve(Home),
) {
  const loader = { open: jest.fn<void, [string]>() };

  TestBed.configureTestingModule({
    providers: [
      { provide: APP_BASE_HREF, useValue: baseHref },
      { provide: PageLoader, useValue: loader },
      provideRouter(
        [
          { path: 'home', component: Home },
          { path: 'other', component: Home },
          { path: 'slow', loadComponent: slow },
          { path: 'users', loadComponent: load },
        ],
        withNavigationErrorHandler(openInNewBuild),
      ),
    ],
  });

  const fetchMock = installFetch(fetchImpl);

  return {
    router: TestBed.inject(Router),
    loader,
    stale: TestBed.inject(StaleBuild),
    fetchMock,
  };
}

afterEach(() => {
  restoreFetch?.();
  restoreFetch = undefined;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('isMissingChunk', () => {
  it.each([
    ['Chromium message', new TypeError(CHROMIUM_ERROR)],
    ['Firefox message', new TypeError(FIREFOX_ERROR)],
    ['Safari message', new TypeError(SAFARI_ERROR)],
    [
      'ChunkLoadError',
      Object.assign(new Error('Loading chunk 4 failed.'), { name: 'ChunkLoadError' }),
    ],
    ['cause one level deep', new Error('wrapper', { cause: new TypeError(CHROMIUM_ERROR) })],
  ])('recognises %s', (_label, error) => {
    expect(isMissingChunk(error)).toBe(true);
  });

  it.each([
    ['HttpErrorResponse', new HttpErrorResponse({ status: 404, url: '/chunk-abc.js' })],
    [
      'HttpErrorResponse wrapping a chunk message',
      new HttpErrorResponse({ status: 404, error: new TypeError(CHROMIUM_ERROR) }),
    ],
    ['plain Error', new Error('Something went wrong')],
    [
      'cause two levels deep',
      new Error('outer', { cause: new Error('inner', { cause: new TypeError(CHROMIUM_ERROR) }) }),
    ],
    ['null', null],
  ])('ignores %s', (_label, error) => {
    expect(isMissingChunk(error)).toBe(false);
  });
});

describe('openInNewBuild', () => {
  it.each([200, 404])(
    'opens the target once after a completed navigation when the server answers %i',
    async status => {
      const okFetch: FetchImpl = () => Promise.resolve(response(status));
      const { router, loader, stale, fetchMock } = setup(missingChunk, okFetch);

      await router.navigateByUrl('/home');
      expect(router.navigated).toBe(true);
      expect(stale.failed()).toBe(false);

      await router.navigateByUrl('/users?page=2').catch(() => undefined);
      expect(await stale.leaving()).toBe(true);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] ?? [];
      expect(url).toBe('/admin/users?page=2');
      expect(init?.method).toBe('HEAD');
      expect(init?.cache).toBe('no-store');
      expect(init?.credentials).toBe('same-origin');
      expect(init?.redirect).toBe('follow');
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(loader.open).toHaveBeenCalledTimes(1);
      expect(loader.open).toHaveBeenCalledWith('/admin/users?page=2');
      expect(stale.failed()).toBe(false);
      expect(stale.target()).toBeNull();
    },
  );

  it('shows the notice without opening when the server request rejects', async () => {
    const rejectFetch: FetchImpl = () => Promise.reject(new TypeError('Failed to fetch'));
    const { router, loader, stale } = setup(missingChunk, rejectFetch);

    await router.navigateByUrl('/home');
    await router.navigateByUrl('/users?page=2').catch(() => undefined);
    expect(await stale.leaving()).toBe(false);

    expect(loader.open).not.toHaveBeenCalled();
    expect(stale.failed()).toBe(true);
    expect(stale.target()).toBe('/admin/users?page=2');
  });

  it('shows the notice without opening when the server answers 503', async () => {
    const { router, loader, stale } = setup(missingChunk, () => Promise.resolve(response(503)));

    await router.navigateByUrl('/home');
    await router.navigateByUrl('/users?page=2').catch(() => undefined);
    expect(await stale.leaving()).toBe(false);

    expect(loader.open).not.toHaveBeenCalled();
    expect(stale.failed()).toBe(true);
    expect(stale.target()).toBe('/admin/users?page=2');
  });

  it('shows the notice without opening when the server request times out', async () => {
    const timeoutFetch: FetchImpl = (_input, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation timed out.', 'TimeoutError'));
        });
      });
    };
    const { router, loader, stale } = setup(missingChunk, timeoutFetch);

    await router.navigateByUrl('/home');
    jest.useFakeTimers();

    await router.navigateByUrl('/users?page=2').catch(() => undefined);
    const leaving = stale.leaving();

    await jest.advanceTimersByTimeAsync(5_000);
    expect(await leaving).toBe(false);

    expect(loader.open).not.toHaveBeenCalled();
    expect(stale.failed()).toBe(true);
    expect(stale.target()).toBe('/admin/users?page=2');
  });

  it('opens only the second target when two failures happen one after the other', async () => {
    const resolvers: ((value: Response) => void)[] = [];
    const deferredFetch: FetchImpl = () => {
      return new Promise<Response>(resolve => {
        resolvers.push(resolve);
      });
    };
    const { router, loader, stale, fetchMock } = setup(missingChunk, deferredFetch);

    await router.navigateByUrl('/home');
    await router.navigateByUrl('/users?page=1').catch(() => undefined);
    const first = stale.leaving();

    await router.navigateByUrl('/users?page=2').catch(() => undefined);
    const second = stale.leaving();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    resolvers[0]?.(response(200));
    expect(await first).toBe(false);
    expect(loader.open).not.toHaveBeenCalled();

    resolvers[1]?.(response(200));
    expect(await second).toBe(true);

    expect(loader.open).toHaveBeenCalledTimes(1);
    expect(loader.open).toHaveBeenCalledWith('/admin/users?page=2');
    expect(stale.failed()).toBe(false);
  });

  it('clears the notice after a later navigation succeeds', async () => {
    const { router, stale } = setup(missingChunk, () => Promise.resolve(response(503)));

    await router.navigateByUrl('/home');
    await router.navigateByUrl('/users?page=2').catch(() => undefined);
    expect(await stale.leaving()).toBe(false);
    expect(stale.failed()).toBe(true);
    expect(stale.target()).toBe('/admin/users?page=2');

    await router.navigateByUrl('/other');

    expect(stale.failed()).toBe(false);
    expect(stale.target()).toBeNull();
  });

  it('ignores a late server answer after NavigationSkipped', async () => {
    const resolvers: ((value: Response) => void)[] = [];
    const deferredFetch: FetchImpl = () => {
      return new Promise<Response>(resolve => {
        resolvers.push(resolve);
      });
    };
    const { router, loader, stale } = setup(missingChunk, deferredFetch);

    await router.navigateByUrl('/home');
    await router.navigateByUrl('/users?page=2').catch(() => undefined);
    const leaving = stale.leaving();

    const skipped: NavigationSkipped[] = [];
    const sub = router.events.subscribe(event => {
      if (event instanceof NavigationSkipped) {
        skipped.push(event);
      }
    });
    await router.navigateByUrl('/home');
    sub.unsubscribe();

    expect(skipped).toHaveLength(1);
    resolvers[0]?.(response(200));
    expect(await leaving).toBe(false);
    expect(await stale.leaving()).toBe(false);
    expect(loader.open).not.toHaveBeenCalled();
    expect(stale.failed()).toBe(false);
    expect(stale.target()).toBeNull();
  });

  it('ignores a late server answer while a second navigation is still loading', async () => {
    const resolvers: ((value: Response) => void)[] = [];
    const deferredFetch: FetchImpl = () => {
      return new Promise<Response>(resolve => {
        resolvers.push(resolve);
      });
    };
    let finishSecond: ((component: typeof Home) => void) | undefined;
    const pendingRoute = (): Promise<typeof Home> =>
      new Promise<typeof Home>(resolve => {
        finishSecond = resolve;
      });
    const { router, loader, stale } = setup(missingChunk, deferredFetch, '/admin/', pendingRoute);

    await router.navigateByUrl('/home');
    await router.navigateByUrl('/users?page=2').catch(() => undefined);
    const leaving = stale.leaving();

    const started: NavigationStart[] = [];
    const sub = router.events.subscribe(event => {
      if (event instanceof NavigationStart) {
        started.push(event);
      }
    });
    const second = router.navigateByUrl('/slow');
    await new Promise<void>(resolve => {
      setTimeout(resolve, 0);
    });
    sub.unsubscribe();

    expect(started).toHaveLength(1);
    expect(finishSecond).toBeDefined();

    resolvers[0]?.(response(200));
    expect(await leaving).toBe(false);
    expect(await stale.leaving()).toBe(false);
    expect(loader.open).not.toHaveBeenCalled();

    finishSecond?.(Home);
    expect(await second).toBe(true);
    expect(loader.open).not.toHaveBeenCalled();
  });

  it('shows the notice without opening when the first navigation of a document fails', async () => {
    const { router, loader, stale, fetchMock } = setup(missingChunk);

    expect(router.navigated).toBe(false);
    await router.navigateByUrl('/users?page=2').catch(() => undefined);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await stale.leaving()).toBe(false);
    expect(loader.open).not.toHaveBeenCalled();
    expect(stale.failed()).toBe(true);
    expect(stale.target()).toBe('/admin/users?page=2');
    // a bookmark or a shared link leads to the wanted page (issue 3036)
    expect(TestBed.inject(Location).path()).toBe('/users?page=2');
  });

  it('does nothing for other navigation errors', async () => {
    const { router, loader, stale, fetchMock } = setup(() => Promise.reject(new Error('Boom')));

    await router.navigateByUrl('/home');
    await router.navigateByUrl('/users?page=2').catch(() => undefined);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(loader.open).not.toHaveBeenCalled();
    expect(stale.failed()).toBe(false);
    expect(stale.target()).toBeNull();
  });
});
