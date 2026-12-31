import { APP_BASE_HREF } from '@angular/common';
import {
  type ApplicationConfig,
  type ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  destroyPlatform,
  ErrorHandler,
} from '@angular/core';
import { bootstrapAppScopedEarlyEventContract } from '@angular/core/primitives/event-dispatch';
import { TestBed } from '@angular/core/testing';
import {
  bootstrapApplication,
  provideClientHydration,
  withIncrementalHydration,
} from '@angular/platform-browser';
import {
  provideServerRendering,
  renderApplication,
  ɵENABLE_DOM_EMULATION as ENABLE_DOM_EMULATION,
} from '@angular/platform-server';
import { provideRouter, Router, withNavigationErrorHandler } from '@angular/router';
import { openInNewBuild, PageLoader, StaleBuild } from '@basic/features/stale-build';

import { provideCoreTexts } from '../../../../libs/core/testing/texts';

import { App } from './app';
import { localeResolver } from './i18n/locale-resolver';

@Component({
  selector: 'bx-public-layout',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<main id="main"><h1>Server heading</h1><p>Server paragraph</p>
  <form><input /><button>Send</button></form></main>`,
})
class Page {}

describe('Public page hydration', () => {
  it('keeps the original main after a failed first import until recovery', async () => {
    TestBed.resetTestingModule();
    const runtime = globalThis as typeof globalThis & { ngServerMode?: boolean };
    const previous = runtime.ngServerMode;
    const head = document.head.innerHTML;
    const body = document.body.innerHTML;
    const open = jest.fn();
    const missing = new TypeError('Failed to fetch dynamically imported module: /chunk-page.js');
    const handleError = jest.fn();
    let app: ApplicationRef | undefined;
    const providers = (server: boolean): ApplicationConfig['providers'] => [
      provideCoreTexts(),
      { provide: APP_BASE_HREF, useValue: '/' },
      provideClientHydration(withIncrementalHydration()),
      { provide: PageLoader, useValue: { open } },
      { provide: ErrorHandler, useValue: { handleError } },
      provideRouter(
        [
          {
            path: '',
            pathMatch: 'full',
            resolve: { locale: localeResolver },
            loadComponent: () => (server ? Promise.resolve(Page) : Promise.reject(missing)),
          },
          { path: 'working', component: Page },
          { path: 'broken', loadComponent: () => Promise.reject(new Error('Application error')) },
          { path: 'contact', loadComponent: () => Promise.reject(missing) },
        ],
        withNavigationErrorHandler(openInNewBuild),
      ),
    ];
    try {
      runtime.ngServerMode = true;
      document.body.innerHTML = '<bx-root></bx-root>';
      const html = await renderApplication(
        context =>
          bootstrapApplication(
            App,
            { providers: [...providers(true), provideServerRendering()] },
            context,
          ),
        {
          document,
          url: 'http://localhost/',
          allowedHosts: ['localhost'],
          platformProviders: [{ provide: ENABLE_DOM_EMULATION, useValue: false }],
        },
      );
      document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
      const main = document.querySelector('main');
      expect(main?.textContent).toContain('Server paragraph');
      runtime.ngServerMode = false;
      bootstrapAppScopedEarlyEventContract(document.body, 'ng', ['click'], []);
      app = await bootstrapApplication(App, { providers: providers(false) });
      await app.whenStable();
      expect(handleError).toHaveBeenCalledWith(missing);
      expect(document.querySelector('main')).toBe(main);
      expect(document.querySelector('main h1')?.textContent).toBe('Server heading');
      expect(document.querySelector<HTMLInputElement>('main input')?.disabled).toBe(true);
      expect(
        main
          ?.querySelector('form')
          ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
      ).toBe(false);
      expect(open).not.toHaveBeenCalled();
      const reload = document.querySelector<HTMLButtonElement>('bx-load-failure button');
      expect(reload?.textContent).toBe('Reload page');
      expect(document.activeElement).toBe(reload);
      reload?.click();
      expect(open).toHaveBeenCalledWith('/');
      const router = app.injector.get(Router);
      await router.navigateByUrl('/working');
      await app.whenStable();
      expect(main?.isConnected).toBe(false);
      expect(document.querySelectorAll('main')).toHaveLength(1);
      expect(document.querySelector<HTMLInputElement>('main input')?.disabled).toBe(false);
      expect(document.querySelector('bx-load-failure')).toBeNull();
      const live = document.querySelector('main');
      await expect(router.navigateByUrl('/broken')).rejects.toThrow('Application error');
      expect(app.injector.get(StaleBuild).failed()).toBe(false);

      // The target document is unreachable. The old page must stay live and the notice
      // must bring the visitor back to the intended path, including query and fragment.
      const previousFetch = Object.getOwnPropertyDescriptor(window, 'fetch');
      try {
        Object.defineProperty(window, 'fetch', {
          configurable: true,
          value: () => Promise.resolve({ status: 503 }),
        });
        const target = '/contact?topic=site#contact-form';
        await expect(router.navigateByUrl(target)).rejects.toBe(missing);
        expect(await app.injector.get(StaleBuild).leaving()).toBe(false);
        await app.whenStable();
        expect(document.querySelector('main')).toBe(live);
        expect(document.querySelector<HTMLInputElement>('main input')?.disabled).toBe(false);
        const retry = document.querySelector<HTMLButtonElement>('bx-load-failure button');
        expect(retry?.textContent).toBe('Reload page');
        expect(document.activeElement).toBe(retry);
        retry?.click();
        expect(open).toHaveBeenLastCalledWith(target);
      } finally {
        if (previousFetch) Object.defineProperty(window, 'fetch', previousFetch);
        else Reflect.deleteProperty(window, 'fetch');
      }
    } finally {
      app?.destroy();
      destroyPlatform();
      runtime.ngServerMode = previous;
      document.head.innerHTML = head;
      document.body.innerHTML = body;
    }
  });
});
