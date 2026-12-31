import { DOCUMENT } from '@angular/common';
import {
  DestroyRef,
  effect,
  type EnvironmentProviders,
  Injectable,
  Injector,
  inject,
  PendingTasks,
  provideEnvironmentInitializer,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Meta, Title } from '@angular/platform-browser';
import { type ActivatedRouteSnapshot, NavigationEnd, Router } from '@angular/router';
import { MediaApi, type MediaRef, shareImageRendition, SiteApi } from '@basic/api';
import {
  DEFAULT_LOCALE,
  type Locale,
  SUPPORTED_LOCALES,
  isLocale,
  localizeSegments,
} from '@basic/i18n';
import { NOT_FOUND_SEO, NotFoundMetadata, SITE_NAME } from '@basic/templates';
import { TranslocoService } from '@jsverse/transloco';
import {
  catchError,
  distinctUntilChanged,
  filter,
  finalize,
  of,
  type Observable,
  skip,
  type Subscription,
  switchMap,
  timeout,
} from 'rxjs';

/**
 * Page metadata of a route, set as `data: { seo: { ... } }` (key `SEO_DATA`). The nearest route towards the leaf that
 * has it wins. A page of a build-out (a legal page, a news list) only adds this to its route; nothing else is needed.
 * Routes in `libs/` cannot import this type (libs never import from apps), so they write the plain object literal;
 * `seo-routes.spec.ts` checks that every key they name exists in all seven languages.
 */
export interface SeoRouteData {
  /** Key of the main catalogue (core + project texts) for `<title>`. */
  readonly titleKey: string;
  /** Key for `<meta name="description">`, at most 160 characters; without it the tag is removed. */
  readonly descriptionKey?: string;
  /** Append the configured site name to this route’s translated or resolved title. */
  readonly siteNameSuffix?: boolean;
  /**
   * `false` marks the page as not for search engines: `<meta name="robots" content="noindex">` and no canonical and
   * no hreflang links (a page that is not indexed must not name alternates). Default `true`.
   */
  readonly indexable?: boolean;
  /** Content metadata supplied by a page resolver, after the locale resolver has run. */
  readonly title?: string;
  readonly description?: string;
  readonly nofollow?: boolean;
  readonly canonicalPath?: string | null;
  readonly previousPath?: string | null;
  readonly nextPath?: string | null;
  readonly feedPath?: string;
  /** Explicit configured origin for blog SEO; null refuses a request-origin fallback. Other pages omit this. */
  readonly origin?: string | null;
  readonly alternates?: readonly { readonly locale: Locale; readonly path: string }[];
  readonly article?: {
    readonly publishedAt: string | null;
    readonly section?: string;
    readonly tags?: readonly string[];
  };
  readonly jsonLd?: Readonly<Record<string, unknown>>;
  /** The page's public head-image projection; an unusable owned image never falls back to the site image. */
  readonly image?: Pick<MediaRef, 'variants' | 'alt'> | null;
}

/** Name of the route data property that carries the `SeoRouteData`. */
export const SEO_DATA = 'seo';

function isSeoRouteData(value: unknown): value is SeoRouteData {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { titleKey?: unknown }).titleKey === 'string'
  );
}

/** Marks every link element written by this service, so that exactly these are replaced on the next navigation. */
const MARKER = 'data-bx-seo';

/** The card type without a share image; a page image would select `summary_large_image`. */
const TWITTER_CARD = 'summary';

/** Whether the title already ends in the site name as a whole word. */
const endsWithName = (title: string, name: string): boolean =>
  title.endsWith(name) && !/[\p{L}\p{M}\p{N}]$/u.test(title.slice(0, title.length - name.length));

/** A JSON string inside an HTML script must never contain an opening tag. */
export const serializeJsonLd = (value: Readonly<Record<string, unknown>>): string =>
  JSON.stringify(value).replace(/</g, '\\u003c');

/**
 * Per-language page metadata in the head: `<title>`, description, robots, `<link rel="canonical">` and
 * `<link rel="alternate" hreflang>` for the seven languages plus `x-default` (the default language).
 *
 * The service listens to the router (`NavigationEnd`), so the server-rendered HTML carries the tags and every client
 * navigation replaces them. A rendered not-found fallback also replaces metadata after a delayed page failure.
 * The language is the active one, which the route resolver has already set (R-12-04); the
 * alternates are the same path with the language segment swapped, and a legal page with its slug in that language.
 *
 * Blog routes explicitly select their configured public origin; missing/invalid values publish no canonical URL.
 * Other pages retain `document.location.origin`. On the server it is the same
 * property: `@angular/ssr` renders with the request URL, which `AngularNodeAppEngine` builds from the `Host` header
 * (validated against `NG_ALLOWED_HOSTS`, see server.ts; other hosts get 400 before any rendering). The scheme comes
 * from the socket (`http`) unless the engine is told to trust the proxy headers (`NG_TRUST_PROXY_HEADERS`, for
 * example `x-forwarded-proto,x-forwarded-host,x-forwarded-port`): without it the engine drops `X-Forwarded-*` and
 * warns, so behind a TLS proxy such as Caddy the canonical URL would say `http`. Header values are never written
 * into the markup themselves; only the validated origin is, and only if it is an `http(s)` origin.
 */
@Injectable({ providedIn: 'root' })
export class PageMeta {
  private readonly injector = inject(Injector);
  private readonly pending = inject(PendingTasks);
  private imageRequest?: Subscription;
  private readonly document = inject(DOCUMENT);
  private readonly notFound = inject(NotFoundMetadata);
  private readonly meta = inject(Meta);
  private readonly router = inject(Router);
  private readonly title = inject(Title);
  private readonly siteName = inject(SITE_NAME);
  private readonly transloco = inject(TranslocoService);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.imageRequest?.unsubscribe());
    effect(() => this.update(this.router.url));

    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe(event => this.update(event.urlAfterRedirects));

    this.transloco.langChanges$
      .pipe(distinctUntilChanged(), skip(1), takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(() => this.update(this.router.url));
  }

  private update(url: string): void {
    this.imageRequest?.unsubscribe();
    const seo: SeoRouteData | undefined = this.notFound.active()
      ? NOT_FOUND_SEO
      : this.seoOf(this.router.routerState.snapshot.root);

    this.clearLinks();
    this.document.head.querySelectorAll(`[data-bx-article]`).forEach(node => node.remove());

    if (seo === undefined) {
      this.meta.removeTag('name="description"');
      this.meta.removeTag('name="robots"');

      return;
    }

    const pageTitle = seo.title ?? this.translate(seo.titleKey);
    const siteName = this.siteName.trim();
    const title =
      seo.siteNameSuffix &&
      pageTitle !== undefined &&
      siteName !== '' &&
      !endsWithName(pageTitle.trim(), siteName)
        ? `${pageTitle} · ${this.siteName}`
        : pageTitle;
    const description =
      seo.description ??
      (seo.descriptionKey === undefined ? undefined : this.translate(seo.descriptionKey));

    if (title !== undefined) {
      this.title.setTitle(title);
    }

    if (description === undefined) {
      this.meta.removeTag('name="description"');
    } else {
      this.meta.updateTag({ name: 'description', content: description });
    }

    if (seo.indexable === false) {
      this.meta.updateTag({
        name: 'robots',
        content: seo.nofollow ? 'noindex,nofollow' : 'noindex',
      });
      this.writeSocial(seo, title, description, undefined);

      return;
    }

    if (seo.nofollow) {
      this.meta.updateTag({ name: 'robots', content: 'nofollow' });
    } else {
      this.meta.removeTag('name="robots"');
    }
    const canonical = this.writeLinks(url, seo);
    this.writeSocial(seo, title, description, canonical);
  }

  /** The `seo` data of the deepest route that has it. */
  private seoOf(root: ActivatedRouteSnapshot): SeoRouteData | undefined {
    let found: SeoRouteData | undefined;

    for (
      let route: ActivatedRouteSnapshot | null = root;
      route !== null;
      route = route.firstChild
    ) {
      const page = route.data['page'] as { seo?: unknown } | undefined;
      const data: unknown = page?.seo ?? route.data[SEO_DATA];

      found = isSeoRouteData(data) ? data : found;
    }

    return found;
  }

  /** The text of a key, or undefined if the catalogue lacks it (Transloco answers with the key itself then). */
  private translate(key: string): string | undefined {
    const text = this.transloco.translate<string>(key);

    return text === '' || text === key ? undefined : text;
  }

  private clearLinks(): void {
    this.document.head.querySelectorAll(`link[${MARKER}]`).forEach(link => link.remove());
  }

  private origin(seo: SeoRouteData): string | undefined {
    if (seo.origin === undefined) return this.document.location?.origin;
    if (seo.origin === null) return undefined;
    try {
      const value = new URL(seo.origin);
      return (value.protocol === 'https:' || value.protocol === 'http:') &&
        value.username === '' &&
        value.password === '' &&
        value.pathname === '/' &&
        value.search === '' &&
        value.hash === ''
        ? value.origin
        : undefined;
    } catch {
      return undefined;
    }
  }

  /** Writes canonical, pagination, feed and language links; answers the canonical address it wrote, if any. */
  private writeLinks(url: string, seo: SeoRouteData): string | undefined {
    const origin = this.origin(seo);
    const [pathname = ''] = url.split(/[?#]/, 1);
    const [, first, ...rest] = pathname.split('/');

    // no absolute origin or no language segment (not found without prefix): no canonical, never a relative one
    if (origin === undefined || !/^https?:\/\//.test(origin) || !isLocale(first)) {
      return undefined;
    }

    const absolute = (locale: Locale): string =>
      `${origin}/${[locale, ...localizeSegments(rest, locale)].join('/')}`;

    const canonical =
      seo.canonicalPath === null
        ? undefined
        : seo.canonicalPath === undefined
          ? absolute(first)
          : `${origin}${seo.canonicalPath}`;
    if (canonical !== undefined) this.addLink({ rel: 'canonical', href: canonical });

    for (const [rel, path] of [
      ['prev', seo.previousPath],
      ['next', seo.nextPath],
    ] as const) {
      if (path) this.addLink({ rel, href: `${origin}${path}` });
    }
    if (seo.feedPath)
      this.addLink({
        rel: 'alternate',
        type: 'application/atom+xml',
        href: `${origin}${seo.feedPath}`,
      });

    if (seo.alternates !== undefined) {
      // second line of defence: the API already offers only the site languages
      const alternates = seo.alternates.filter(alternate => isLocale(alternate.locale));

      for (const alternate of alternates) {
        this.addLink({
          rel: 'alternate',
          hreflang: alternate.locale,
          href: `${origin}${alternate.path}`,
        });
      }
      const fallback = alternates.find(alternate => alternate.locale === DEFAULT_LOCALE);
      if (fallback !== undefined)
        this.addLink({
          rel: 'alternate',
          hreflang: 'x-default',
          href: `${origin}${fallback.path}`,
        });
      return canonical;
    }

    for (const locale of SUPPORTED_LOCALES) {
      this.addLink({ rel: 'alternate', hreflang: locale, href: absolute(locale) });
    }

    this.addLink({ rel: 'alternate', hreflang: 'x-default', href: absolute(DEFAULT_LOCALE) });

    return canonical;
  }

  /** Open Graph and Twitter tags for every page with SEO data; `og:url` only where a canonical link was written. */
  private writeSocial(
    seo: SeoRouteData,
    title: string | undefined,
    description: string | undefined,
    canonical: string | undefined,
  ): void {
    const properties = {
      'og:type': seo.article === undefined ? 'website' : 'article',
      'og:title': title,
      'og:description': description,
      'og:url': canonical,
      'article:published_time': seo.article?.publishedAt,
      'article:section': seo.article?.section,
    };
    for (const [property, content] of Object.entries(properties)) {
      if (content === undefined || content === null) continue;
      const tag = this.meta.updateTag({ property, content });
      tag?.setAttribute('data-bx-article', '');
    }
    this.meta
      .updateTag({ name: 'twitter:card', content: TWITTER_CARD })
      ?.setAttribute('data-bx-article', '');
    if (canonical !== undefined && seo.indexable !== false) this.writeImage(seo, canonical);
    for (const name of seo.article?.tags ?? []) {
      const tag = this.meta.addTag({ property: 'article:tag', content: name }, true);
      tag?.setAttribute('data-bx-article', '');
    }
    if (seo.jsonLd !== undefined && seo.indexable !== false) {
      const script = this.document.createElement('script');
      script.type = 'application/ld+json';
      script.setAttribute('data-bx-article', '');
      const entity = seo.jsonLd['mainEntityOfPage'];
      script.textContent = serializeJsonLd({
        ...seo.jsonLd,
        url: canonical,
        mainEntityOfPage:
          entity !== null && typeof entity === 'object' && !Array.isArray(entity)
            ? { ...entity, '@id': canonical }
            : canonical,
      });
      this.document.head.appendChild(script);
    }
  }

  private writeImage(seo: SeoRouteData, canonical: string): void {
    const raw = this.transloco.getActiveLang();
    const locale = isLocale(raw) ? raw : DEFAULT_LOCALE;
    const image = seo.image;
    const source: Observable<Pick<MediaRef, 'variants' | 'alt'> | null> =
      image !== null && image !== undefined
        ? of(image)
        : this.injector
            .get(SiteApi)
            .get()
            .pipe(
              switchMap(site => {
                const key = site.defaultShareImage;
                return typeof key === 'string' && /^[a-z0-9][a-z0-9_-]{0,99}$/.test(key)
                  ? this.injector.get(MediaApi).byKey(key, locale)
                  : of(null);
              }),
            );
    // Explicitly hold SSR serialization for this bounded read. Navigation cancels the subscription and its task.
    const done = this.pending.add();
    this.imageRequest = source
      .pipe(
        timeout({ first: 4000 }),
        catchError(() => of(null)),
        finalize(done),
      )
      .subscribe(projection => {
        const variant = shareImageRendition(projection);
        if (variant === undefined || projection === null) return;
        const properties = {
          'og:image': new URL(variant.url, canonical).href,
          'og:image:width': String(variant.width),
          'og:image:height': String(variant.height),
          'og:image:alt': projection.alt,
        };
        for (const [property, content] of Object.entries(properties)) {
          this.meta.updateTag({ property, content })?.setAttribute('data-bx-article', '');
        }
        this.meta
          .updateTag({ name: 'twitter:card', content: 'summary_large_image' })
          ?.setAttribute('data-bx-article', '');
      });
  }

  private addLink(attributes: Record<string, string>): void {
    const link = this.document.createElement('link');

    Object.entries(attributes).forEach(([name, value]) => link.setAttribute(name, value));
    link.setAttribute(MARKER, '');
    this.document.head.appendChild(link);
  }
}

/** Starts `PageMeta` with the application, so that the first navigation already writes the head. */
export function providePageMeta(): EnvironmentProviders {
  return provideEnvironmentInitializer(() => void inject(PageMeta));
}
