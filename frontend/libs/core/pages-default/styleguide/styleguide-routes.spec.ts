import { TestBed } from '@angular/core/testing';
import { type ActivatedRouteSnapshot, Router, provideRouter } from '@angular/router';

import { formerSection, styleguideRoutes } from './styleguide-catalogue';
import { STYLEGUIDE_PAGES, pageOfSection } from './styleguide-pages';
import { styleguideRoutes as children } from './styleguide-routes';

/** Runs the guard of the overview for `/<lang>/styleguide?<query>#<fragment>`; `true` or the address it leads to. */
function guard(fragment: string | null, lang = 'de'): true | string {
  const snapshot = {
    fragment,
    queryParams: { utm: 'a' },
    pathFromRoot: [{ paramMap: new Map() }, { paramMap: new Map([['lang', lang]]) }],
  } as unknown as ActivatedRouteSnapshot;
  const result = TestBed.runInInjectionContext(() => formerSection(snapshot, {} as never));

  return result === true ? true : TestBed.inject(Router).serializeUrl(result as never);
}

describe('styleguideRoutes', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));

  it('loads the style guide registry behind the public children API', async () => {
    expect(children).toHaveLength(1);
    expect(children[0]?.path).toBe('');
    expect(await children[0]?.loadChildren?.()).toBe(styleguideRoutes);
  });

  it('has one lazily loaded route per page, none for search engines, the overview with the guard', () => {
    expect(styleguideRoutes.map(route => route.path)).toEqual(
      STYLEGUIDE_PAGES.map(page => page.path),
    );
    expect(styleguideRoutes.every(route => typeof route.loadComponent === 'function')).toBe(true);
    expect(
      styleguideRoutes.every(
        route => (route.data?.['seo'] as { indexable?: boolean } | undefined)?.indexable === false,
      ),
    ).toBe(true);
    expect(styleguideRoutes[0]?.canActivate).toEqual([formerSection]);
    expect(
      styleguideRoutes.filter(route => route.canActivate !== undefined).map(route => route.path),
    ).toEqual(['', 'components/data', 'templates', 'features']);
  });

  it('leads an address of the former one-page style guide to the page of its section', () => {
    expect(guard('actions-links')).toBe('/de/styleguide/components/actions?utm=a#actions-links');
    expect(guard('basics-color-roles')).toBe('/de/styleguide/basics?utm=a#basics-color-roles');
    expect(guard('forms-choices', 'fr')).toBe('/fr/styleguide/forms?utm=a#forms-choices');
    expect(guard('overlays-toast')).toBe('/de/styleguide/components/feedback?utm=a#overlays-toast');
    expect(guard('content-formatting-table')).toBe(
      '/de/styleguide/content-formatting?utm=a#content-formatting-table',
    );
    expect(guard('admin-states')).toBe('/de/styleguide/features?utm=a#admin-states');
  });

  it('leads the removed admin shell to the admin frame', () => {
    expect(guard('shells-admin')).toBe('/de/styleguide/templates?utm=a#admin-layout');
  });

  it('moves both former block addresses to the CMS route and supplies its lazy page', async () => {
    expect(guard('blocks')).toBe('/de/styleguide/components/cms?utm=a#blocks');
    const route = styleguideRoutes.find(route => route.path === 'components/data');
    expect(route?.canActivate).toEqual([formerSection]);
    const cms = styleguideRoutes.find(route => route.path === 'components/cms');
    expect(typeof (await cms?.loadComponent?.())).toBe('function');
    expect(pageOfSection('blocks-embed')?.page.path).toBe('components/cms');
  });

  it('redirects former mail anchors to the single email page', () => {
    for (const anchor of ['shells-email', 'mails-contact', 'mails-sign-in']) {
      expect(guard(anchor)).toBe('/de/styleguide/email?utm=a#shells-email');
    }
    const anchors = STYLEGUIDE_PAGES.flatMap(page => page.sections.map(section => section.anchor));
    expect(new Set(anchors).size).toBe(anchors.length);
    expect(STYLEGUIDE_PAGES.filter(page => page.key === 'email')).toHaveLength(1);
  });

  it('keeps the overview without a fragment or with one that no page has', () => {
    expect(guard(null)).toBe(true);
    expect(guard('main')).toBe(true);
    expect(pageOfSection('main')).toBeNull();
  });

  it('knows every section of the former page', () => {
    const former = [
      ...['color-roles', 'color-palettes', 'spacing', 'type-scale', 'radius', 'elevation'],
      ...['texture-glass', 'focus-ring', 'motion', 'typography', 'lists', 'layers'],
      ...['own-component'],
    ].map(name => `basics-${name}`);

    for (const id of [
      ...former,
      'themes',
      'actions-icons',
      'navigation-menu',
      'brand',
      'contact',
    ]) {
      expect({ id, found: pageOfSection(id) !== null }).toEqual({ id, found: true });
    }
  });
});
