import { Injector, inject, RESPONSE_INIT, runInInjectionContext } from '@angular/core';
import {
  type ActivatedRouteSnapshot,
  type CanMatchFn,
  RedirectCommand,
  type ResolveFn,
  Router,
  type Routes,
  type UrlMatcher,
  UrlSegment,
} from '@angular/router';
import {
  ManagedPagesApi,
  type ManagedPublicPage,
  markUnavailable,
  SiteApi,
  toApiError,
} from '@basic/api';
import { DEFAULT_LOCALE, isLocale, type Locale, localizedPages, pagePaths } from '@basic/i18n';
import { NOT_FOUND_SEO } from '@basic/templates';
import { TranslocoService } from '@jsverse/transloco';
import { catchError, forkJoin, from, map, type Observable, of, switchMap } from 'rxjs';

import { BlockRegistry } from '../../components/blocks/block-registry';

export interface ManagedView {
  readonly display?: 'list' | 'grid';
  readonly status: number;
  readonly data: ManagedPublicPage | null;
  readonly seo: Readonly<Record<string, unknown>>;
}
function nonempty(value: string | undefined): string | undefined {
  return value === '' ? undefined : value;
}
export function siteRedirectTarget(target: unknown): string | null {
  return typeof target === 'string' &&
    /^\/[a-z]{2}(\/[a-z0-9]+(-[a-z0-9]+)*)*$/.test(target) &&
    isLocale(target.split('/')[1])
    ? target
    : null;
}
/** A Group redirect target is always a path of this site: `/<locale>/<segments>`, never a scheme or host. */
export function groupRedirectTarget(page: ManagedPublicPage): string | null {
  return page.kind === 'group' &&
    page.mode === 'redirect_first_child' &&
    typeof page.redirectTo === 'string' &&
    page.redirectTo.split('/').length > 2
    ? siteRedirectTarget(page.redirectTo)
    : null;
}
export const resolveManagedPage: ResolveFn<ManagedView | RedirectCommand> = route =>
  resolveManagedPath(route, route.paramMap.get('managedPath') ?? '');
/**
 * The Page the site designates as its home (`GET /api/site` → `home.paths`): it answers the start address `/<lang>`
 * instead of the starter start page, with the same view and metadata as at its own address.
 */
export const resolveHomePage: ResolveFn<ManagedView | RedirectCommand> = route => {
  const raw = route.parent?.paramMap.get('lang');
  const locale: Locale = isLocale(raw) ? raw : DEFAULT_LOCALE;
  const injector = inject(Injector);
  const response = inject(RESPONSE_INIT, { optional: true });
  return inject(SiteApi)
    .get()
    .pipe(
      switchMap(site => {
        if (site.contentModel === 'v4') {
          return runInInjectionContext(injector, () => resolveManagedPath(route, ''));
        }
        const path = site.home?.paths?.[locale];
        return path
          ? runInInjectionContext(injector, () => resolveManagedPath(route, path))
          : of(homeMissing());
      }),
      catchError(() => {
        // the site settings could not be read: a temporary failure, never the start page (issue 1133)
        markUnavailable(response);
        return of({ status: 503, data: null, seo: UNAVAILABLE_SEO });
      }),
    );
};
/**
 * Matches the start address unless the start page is the right answer. It decides on the answer of `GET /api/site`,
 * never on a timer: the request is bounded by `SiteApi` itself, and the layout shares it, so a slow API costs one wait.
 * The start page is right when the settings were read and designate no home Page for the language, and when the API
 * answers 404 (a definite "no site settings", the starter without a backend). An error, a 5xx or a timeout means the
 * state cannot be determined: the route matches and its resolver answers 503 instead of rendering the starter start
 * page with 200 (issue 1133).
 */
export const homePageDesignated: CanMatchFn = () => {
  const raw =
    inject(Router).getCurrentNavigation()?.extractedUrl.root.children['primary']?.segments[0]?.path;
  const locale: Locale = isLocale(raw) ? raw : DEFAULT_LOCALE;
  return inject(SiteApi)
    .get()
    .pipe(
      map(site => Boolean(site.home?.paths?.[locale])),
      catchError(error => of(toApiError(error).status !== 404)),
    );
};
/**
 * The head of a page that could not be read. A failed request says nothing about the page, so neither the server, which
 * answers 503, nor the browser takes the address out of the index (issues 3054 and 3036).
 */
const UNAVAILABLE_SEO: ManagedView['seo'] = {
  titleKey: 'blog.error',
  indexable: true,
  canonicalPath: null,
  alternates: [],
};
function homeMissing(): ManagedView {
  return {
    status: 404,
    data: null,
    seo: NOT_FOUND_SEO,
  };
}
function resolveManagedPath(
  route: ActivatedRouteSnapshot,
  path: string,
): Observable<ManagedView | RedirectCommand> {
  const response = inject(RESPONSE_INIT, { optional: true });
  const router = inject(Router);
  const texts = inject(TranslocoService);
  const registry = inject(BlockRegistry);
  const api = inject(ManagedPagesApi),
    site = inject(SiteApi);
  const raw = route.parent?.paramMap.get('lang');
  const locale: Locale = isLocale(raw) ? raw : DEFAULT_LOCALE;
  const query = route.queryParamMap.get('page') ?? '1';
  const validPage =
    /^[1-9][0-9]{0,5}$/.test(query) &&
    Number(query) <= 100000 &&
    route.queryParamMap.getAll('page').length <= 1;
  const missing = (status: number): ManagedView => {
    // SSR also resolves the destination; its failure must not replace an already issued redirect.
    const redirecting =
      response?.status !== undefined && response.status >= 300 && response.status < 400;
    if (status === 503 && !redirecting) markUnavailable(response);
    else if (response && !redirecting) {
      response.status = status;
      if (status === 410) {
        const headers = new Headers(response.headers);
        headers.set('Cache-Control', 'no-store');
        response.headers = headers;
      }
    }
    return {
      status,
      data: null,
      seo: status === 404 || status === 410 ? NOT_FOUND_SEO : UNAVAILABLE_SEO,
    };
  };
  if (
    path.length > 16384 ||
    (path !== '' &&
      path
        .split('/')
        .some(segment => segment.length > 160 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(segment)))
  )
    return of(missing(404));
  return forkJoin({
    page: api.resolve(locale, path, validPage ? Number(query) : 1),
    site: site.get().pipe(catchError(() => of(null))),
  }).pipe(
    map(({ page, site }): ManagedView | RedirectCommand => {
      // Only ordinary v4 Pages ignore pagination; the shared route also serves paged Groups and v3 listings.
      const ignoresPagination = page.contentModel === 'v4' && page.kind === 'page';
      if (!ignoresPagination && !validPage) return missing(404);
      const target =
        page.kind === 'group' ? groupRedirectTarget(page) : siteRedirectTarget(page.redirectTo);
      if (page.redirectTo && target === null) return missing(404);
      // Redirect mode: SSR answers with the redirect and the browser navigates, so no empty Group page exists.
      if (target !== null) {
        // Group targets can change; a historical topic slug is a permanent redirect.
        if (response) {
          response.status = response.status === 301 || page.kind !== 'group' ? 301 : 302;
          const headers = new Headers(response.headers);
          headers.set('Cache-Control', 'private, no-store');
          response.headers = headers;
        }
        const destination = router.parseUrl(target);
        destination.queryParams = route.queryParams ?? {};
        return new RedirectCommand(destination, { replaceUrl: true });
      }
      if (
        (!ignoresPagination && Number(query) > Math.max(1, page.pages)) ||
        (page.tag && page.total === 0)
      )
        return missing(404);
      // Keep a redirect status while SSR resolves the destination.
      if (
        response &&
        !(response.status !== undefined && response.status >= 300 && response.status < 400)
      )
        response.status = 200;
      const content = page.content;
      const categoryNames = content?.categories?.map(category => category.name);
      const tagNames = content?.tags?.map(tag => tag.name) ?? [];
      const imageUrl = content?.teaserMedia?.variants.at(-1)?.url;
      const caption = content?.teaserCaption?.trim();
      const origin = site?.blog?.origin;
      const imageHref =
        content?.kind === 'post' && origin && imageUrl && (page.contentModel === 'v4' || caption)
          ? new URL(imageUrl, origin).href
          : undefined;
      const breadcrumb =
        page.contentModel === 'v4' && page.breadcrumbs.length
          ? {
              '@type': 'BreadcrumbList',
              itemListElement: page.breadcrumbs.map((step, index) => ({
                '@type': 'ListItem',
                position: index + 1,
                name: step.name,
                ...(origin ? { item: origin + step.path } : {}),
              })),
            }
          : undefined;
      const listingSeo = page.contentModel === 'v4' ? page.seo : undefined;
      const blog = page.kind === 'listing' || content?.kind === 'post';
      const publishedDescription =
        nonempty(content?.seo.description) ?? nonempty(listingSeo?.description);
      const leadDescription =
        nonempty(content?.excerpt) ?? nonempty(page.kind === 'listing' ? page.excerpt : undefined);
      return {
        status: 200,
        display: site?.blog?.view ?? 'grid',
        data: page,
        seo: {
          origin: site?.blog?.origin ?? null,
          image:
            content?.teaserMedia ?? (content?.seo.hasHeadImage ? { variants: [], alt: '' } : null),
          titleKey: 'blog.title',
          siteNameSuffix: blog,
          title: page.tag
            ? texts.translate('blog.topicTitle', { tag: page.tag.name, listing: page.name })
            : (nonempty(content?.seo.title) ??
              nonempty(listingSeo?.title) ??
              content?.title ??
              page.name),
          descriptionKey: blog ? 'blog.description' : undefined,
          description: page.tag
            ? texts.translate('blog.topicDescription', { tag: page.tag.name, listing: page.name })
            : (publishedDescription ?? (blog ? leadDescription : (content?.excerpt ?? page.name))),
          indexable: page.tag
            ? (page.seo?.indexable ?? false)
            : (listingSeo?.indexable ?? !(content?.seo.noindex ?? false)),
          nofollow: content?.seo.nofollow ?? listingSeo?.nofollow ?? false,
          canonicalPath: page.tag
            ? (page.seo?.canonicalPath ?? null)
            : listingSeo
              ? listingSeo.canonicalPath
              : page.href + (!ignoresPagination && Number(query) > 1 ? '?page=' + query : ''),
          previousPath: listingSeo?.previousPath,
          nextPath: listingSeo?.nextPath,
          ...(page.kind === 'listing' && page.feedPath ? { feedPath: page.feedPath } : {}),
          alternates: page.tag ? (page.seo?.alternates ?? []) : page.alternates,
          ...(breadcrumb && page.kind === 'listing' && page.tag?.kind === 'category'
            ? {
                jsonLd: { '@context': 'https://schema.org', '@type': 'CollectionPage', breadcrumb },
              }
            : {}),
          ...(content?.kind === 'post'
            ? {
                article: {
                  publishedAt: content.publishedAt,
                  ...(categoryNames?.length ? { section: categoryNames.join(', ') } : {}),
                  tags: tagNames,
                },
                jsonLd: {
                  '@context': 'https://schema.org',
                  '@type': 'BlogPosting',
                  ...(breadcrumb ? { mainEntityOfPage: { '@type': 'WebPage', breadcrumb } } : {}),
                  headline: content.title,
                  description: content.excerpt,
                  datePublished: content.publishedAt,
                  inLanguage: locale,
                  ...(categoryNames?.length ? { articleSection: categoryNames } : {}),
                  ...(imageHref
                    ? {
                        image: caption
                          ? { '@type': 'ImageObject', url: imageHref, caption }
                          : imageHref,
                      }
                    : {}),
                  keywords: tagNames,
                },
              }
            : {}),
        },
      };
    }),
    switchMap(view => {
      if (view instanceof RedirectCommand) return of(view);

      const blocks =
        view.data?.content?.blocks ?? (view.data?.kind === 'listing' ? view.data.intro : []) ?? [];
      const types = [...new Set(blocks.map(block => block.type))].filter(type =>
        registry.has(type),
      );

      // Keep the previous page until the target's head and block components can render together.
      return types.length
        ? from(Promise.all(types.map(type => registry.resolve(type)))).pipe(map(() => view))
        : of(view);
    }),
    catchError(error => {
      const status = toApiError(error).status;
      return of(missing(status === 404 || status === 410 ? status : 503));
    }),
  );
}
export const matchManagedPage: UrlMatcher = segments => {
  const reserved = new Set([
    'admin',
    'api',
    'media',
    'assets',
    'styleguide',
    'login',
    'account',
    ...localizedPages()
      .flatMap(pagePaths)
      .map(path => path.split('/')[0]),
  ]);
  if (reserved.has(segments[0]?.path)) return null;
  if (
    !segments.length ||
    segments.some(
      segment =>
        Object.keys(segment.parameters).length ||
        segment.path.length > 160 ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(segment.path),
    )
  )
    return null;
  return {
    consumed: segments,
    posParams: { managedPath: new UrlSegment(segments.map(segment => segment.path).join('/'), {}) },
  };
};
/** Shared by home and managed routes; import through @basic/contexts/blog to keep the renderer lazy. */
export const loadManagedPage: NonNullable<Routes[number]['loadComponent']> = () =>
  import('./public/managed-page').then(module => module.ManagedPage);

export const managedPageRoutes: Routes = [
  {
    matcher: matchManagedPage,
    resolve: { page: resolveManagedPage },
    runGuardsAndResolvers: 'paramsOrQueryParamsChange',
    loadComponent: loadManagedPage,
  },
];
