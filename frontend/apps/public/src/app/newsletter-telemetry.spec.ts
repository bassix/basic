import { ApplicationRef, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { SiteApi } from '@basic/api';
import { newsletterRoutes } from '@basic/contexts/newsletter/public';
import { provideUsageTracker } from '@basic/contexts/statistics';
import { of } from 'rxjs';

@Component({ template: '' })
class Page {}

async function visit(router: Router, path: string): Promise<void> {
  await router.navigateByUrl(path);
  await TestBed.inject(ApplicationRef).whenStable();
  await new Promise(resolve => setTimeout(resolve));
}

it('counts newsletter visits without transmitting the access link', async () => {
  const sent = jest.fn<Promise<unknown>, [string, RequestInit]>().mockResolvedValue({});
  const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
  Object.defineProperty(globalThis, 'fetch', { value: sent, configurable: true });
  try {
    const site = { modules: ['statistics'], blog: { origin: document.location.origin } };
    TestBed.configureTestingModule({
      providers: [
        { provide: SiteApi, useValue: { get: () => of(site) } },
        provideRouter([
          {
            path: ':lang',
            canMatch: [(_, segments) => ['en', 'de'].includes(segments[0]?.path ?? '')],
            children: [
              ...newsletterRoutes.map(({ path, data }) => ({ path, data, component: Page })),
              { path: '**', component: Page },
            ],
          },
          { path: '**', component: Page },
        ]),
        provideUsageTracker(),
      ],
    });
    const router = TestBed.inject(Router);
    const id = 'ab'.repeat(16);
    const signature = 'cd'.repeat(16);
    await visit(router, '/en/newsletter/confirm/abcdefghijklmnopqrstuv');
    await visit(router, `/en/newsletter/unsubscribe/${id}.${signature}`);
    await visit(router, `/de/newsletter/preferences/${id}.abcdefab.${signature}`);

    const missing = document.body.appendChild(document.createElement('bx-not-found-page'));
    try {
      await visit(router, `/en/newsletter/preferences/${id}.abcdefab.${signature}/extra`);
      await visit(router, `/newsletter/unsubscribe/${id}.${signature}`);
      await visit(router, '/en/newsletter%252Fconfirm%252Fabcdefghijklmnopqrstuv');
      await visit(router, `/en/newsletter%25252Fpreferences/${id}.abcdefab.${signature}`);
      await visit(router, '/en/newsletter/archive/extra');
    } finally {
      missing.remove();
    }

    expect(
      sent.mock.calls.map(([, init]) => JSON.parse(String(init.body as string)) as unknown),
    ).toEqual([
      { event: 'pageview', path: '/en/newsletter/confirm' },
      { event: 'pageview', path: '/en/newsletter/unsubscribe' },
      { event: 'pageview', path: '/de/newsletter/preferences' },
      { event: 'notfound', path: '/en/newsletter/preferences' },
      { event: 'notfound', path: '/newsletter/unsubscribe' },
      { event: 'notfound', path: '/' },
      { event: 'notfound', path: '/' },
      { event: 'notfound', path: '/en/newsletter/archive/extra' },
    ]);
    for (const [, init] of sent.mock.calls) expect(init.referrer).toBe('');
  } finally {
    if (original) Object.defineProperty(globalThis, 'fetch', original);
    else Reflect.deleteProperty(globalThis, 'fetch');
  }
});
