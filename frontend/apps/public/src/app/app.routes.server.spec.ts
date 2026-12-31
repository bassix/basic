import { RenderMode } from '@angular/ssr';
import { type PageSlugs, pagePaths, TOPIC_SLUGS } from '@basic/i18n';
import { STYLEGUIDE_PAGES } from '@basic/pages-default/styleguide';
import { STARTER_PRESENTATION } from '@project/site';

import { serverRoutes } from './app.routes.server';

describe('serverRoutes', () => {
  const entry = (path: string) => serverRoutes.find(route => route.path === path);

  it('renders every localized e-mail confirmation page on the server', () => {
    for (const path of pagePaths('account/confirm-email')) {
      expect(entry(':lang/' + path)?.renderMode).toBe(RenderMode.Server);
    }
  });

  it.each([
    ...(STARTER_PRESENTATION
      ? Object.values(TOPIC_SLUGS).flatMap(slugs => Object.values(slugs))
      : []),
    'legal-notice',
    'privacy',
    'terms',
    'impressum',
    'datenschutz',
    'agb',
    'nota-prawna',
    'polityka-prywatnosci',
    'mentions-legales',
    'confidentialite',
    'aviso-legal',
    'privacidad',
    'juridische-informatie',
    'privacyverklaring',
    'algemene-voorwaarden',
    'note-legali',
    'informativa-privacy',
    'termini-e-condizioni',
    'contact',
    'contact/thanks',
    'kontakt',
    'kontakt/danke',
    'contatti/grazie',
    'styleguide',
    'styleguide/principles',
    'styleguide/components/actions',
    'styleguide/forms',
    'styleguide/applications',
  ])('renders /:lang/%s on the server and answers 200', slug => {
    const route = entry(`:lang/${slug}`);

    expect(route?.renderMode).toBe(RenderMode.Server);
    expect(route && 'status' in route ? route.status : undefined).toBeUndefined();
  });

  /** The server routes of a project with these page addresses. */
  const pathsWith = (presentation: boolean, slugs: Record<string, PageSlugs>): string[] => {
    let paths: string[] = [];
    jest.isolateModules(() => {
      jest.doMock('@project/site', () => ({ STARTER_PRESENTATION: presentation }));
      jest.doMock('@project/page-slugs', () => ({ PROJECT_PAGE_SLUGS: slugs }));
      const { serverRoutes: routes } = jest.requireActual<{ serverRoutes: typeof serverRoutes }>(
        './app.routes.server',
      );
      paths = routes.map(route => route.path);
    });

    return paths;
  };

  it('leaves both the modules id and its exact path to a build-out', () => {
    const paths = pathsWith(false, { modules: TOPIC_SLUGS.modules });
    expect(paths).toContain(':lang/about/modules');
    expect(paths).not.toContain(':lang/about/outlook');
  });

  it('lists every server route exactly once', () => {
    const paths = serverRoutes.map(route => route.path);

    expect(new Set(paths).size).toBe(paths.length);
  });

  // counted without the pages of the project, which may add its own (issue 2599)
  it.each([true, false])('lists the starter routes, presentation %s', presentation => {
    const paths = pathsWith(presentation, {});

    // Contact: 4 addresses over seven languages; thanks: 7; newsletter token pages: 3; account pages share some addresses.
    // 12 distinct task paths per language plus root (4), profile and password (6 each), privacy and email (5 each).
    // Token-less newsletter pages: 3; starter topics: 5 × 7. Managed routes use the final guarded catch-all.
    expect(paths).toHaveLength(
      1 +
        STYLEGUIDE_PAGES.length +
        21 +
        4 +
        7 +
        3 +
        3 +
        12 * 7 +
        4 +
        2 * 6 +
        2 * 5 +
        (presentation ? 5 * 7 : 0) +
        2,
    );
  });

  it('keeps every managed dynamic path closed until the resolver verifies a published Page', () => {
    const route = entry(':lang/**');
    expect(route?.renderMode).toBe(RenderMode.Server);
    expect(route && 'status' in route ? route.status : undefined).toBe(404);
  });

  it('keeps the catch-all entries last, as 404', () => {
    expect(
      serverRoutes.slice(-2).map(route => [route.path, 'status' in route && route.status]),
    ).toEqual([
      [':lang/**', 404],
      ['**', 404],
    ]);
    expect(serverRoutes.findIndex(route => route.path === ':lang/datenschutz')).toBeLessThan(
      serverRoutes.findIndex(route => route.path === ':lang/**'),
    );
  });
});
