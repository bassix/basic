import { APP_BASE_HREF } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';

import { PageAnchor } from './page-anchor';

function setup(): { anchors: PageAnchor; router: Router } {
  TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', children: [] }])] });

  return { anchors: TestBed.inject(PageAnchor), router: TestBed.inject(Router) };
}

describe('PageAnchor', () => {
  it('builds the href from the current path and the fragment, never a bare fragment', () => {
    const { anchors } = setup();

    expect(anchors.path()).toBe('/');
    expect(anchors.href('main')).toBe('/#main');
  });

  it('keeps the query string, drops an existing fragment, and follows navigation', async () => {
    const { anchors, router } = setup();

    await router.navigateByUrl('/en/styleguide?x=1#section');
    TestBed.tick();

    expect(anchors.path()).toBe('/en/styleguide?x=1');
    expect(anchors.href('actions-links')).toBe('/en/styleguide?x=1#actions-links');

    await router.navigateByUrl('/de/styleguide');
    TestBed.tick();

    expect(anchors.href('actions-links')).toBe('/de/styleguide#actions-links');
  });

  it('starts from the URL the router already holds, as on the server', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', children: [] }])] });
    await TestBed.inject(Router).navigateByUrl('/fr/styleguide');

    expect(TestBed.inject(PageAnchor).href('basics-typography')).toBe(
      '/fr/styleguide#basics-typography',
    );
  });

  it('puts the base path of the app in front, so the admin link stays on its page', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        { provide: APP_BASE_HREF, useValue: '/admin/' },
      ],
    });
    await TestBed.inject(Router).navigateByUrl('/contact-requests?status=spam');

    expect(TestBed.inject(PageAnchor).href('main')).toBe(
      '/admin/contact-requests?status=spam#main',
    );
  });

  it('removes only route-declared secret segments and query parameters', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: ':lang',
            children: [
              {
                path: 'task/:token/:slug',
                data: { secretPathParams: ['token'], secretQueryParams: ['key'] },
                children: [],
              },
              { path: 'ordinary/:token', children: [] },
            ],
          },
        ]),
      ],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/en/task/private;matrix=secret/public?key=hidden&keep=1#old');
    const anchors = TestBed.inject(PageAnchor);
    expect(anchors.href('main')).toBe('/en/task/public?keep=1#main');
    expect(router.url).toContain('/private;matrix=secret/');
    await router.navigateByUrl('/en/ordinary/public?key=visible');
    TestBed.tick();
    expect(anchors.href('main')).toBe('/en/ordinary/public?key=visible#main');
  });
});
