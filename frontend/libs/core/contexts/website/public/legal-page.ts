import { DOCUMENT, isPlatformServer } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  makeStateKey,
  PLATFORM_ID,
  RESPONSE_INIT,
  TransferState,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import {
  LegalApi,
  type LegalContent,
  markUnavailable,
  OperatorApi,
  SiteApi,
  toApiError,
} from '@basic/api';
import { Button, ErrorState, RichText, richTextHeadings, Skeleton } from '@basic/components';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@basic/i18n';
import { DeveloperImprint, LegalLayout, NotFoundPage } from '@basic/templates';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import {
  BehaviorSubject,
  catchError,
  combineLatest,
  forkJoin,
  map,
  type Observable,
  of,
  startWith,
  switchMap,
} from 'rxjs';

type State =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'ready';
      readonly page: LegalContent;
      readonly templateNotice: boolean;
      /** The second-level headings of the text, for the section index of the layout. */
      readonly headings: readonly string[];
    }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'failed' };

/** The status of a failed load, handed from the server render to the browser so that it starts in the same state. */
const FAILURE = makeStateKey<number>('legal-page-failure');

/**
 * The server could not read the site settings and showed the notice; the browser takes that as given, because HTTP
 * errors are not transferred and a second request would replace the rendered page with the loading state.
 */
const SITE_UNAVAILABLE = makeStateKey<boolean>('legal-page-site-unavailable');

/** Only an explicit `false` hides the notice: a missing `legal` object or a value of another type does not. */
const showsNotice = (site: unknown): boolean =>
  (site as { legal?: { templateNotice?: unknown } | null } | null)?.legal?.templateNotice !== false;

const failure = (status: number): State => ({ kind: status === 404 ? 'not-found' : 'failed' });

/**
 * A legal page of the site (`/en/legal-notice`, `/de/impressum`, ...): the page of `GET /api/legal/{locale}/{slug}`
 * in the legal layout with a `bx-rich-text`, whose second-level headings make the section index. The slug of the API
 * comes from the route data (the address is localized, `LEGAL_SLUGS` of `@basic/i18n`). An unknown slug (404) shows
 * the not-found page and answers the server render with status 404; any other failure shows an error with a way to try
 * again. LegalApi hands the public DTO over through TransferState despite the API's no-cache header, so the first
 * browser render keeps the server's text. Later language changes and retries request the page normally.
 * The site settings (`GET /api/site`) are read in parallel for the template notice (R-91-06): only the page request
 * decides between ready, not found and failed; when the settings cannot be read the notice is shown, because a
 * missing setting must not hide a legal warning.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Button,
    ErrorState,
    DeveloperImprint,
    LegalLayout,
    NotFoundPage,
    RichText,
    Skeleton,
    TranslocoPipe,
  ],
  selector: 'bx-legal-page',
  styleUrl: './legal-page.scss',
  templateUrl: './legal-page.html',
})
export class LegalPage {
  protected readonly retry$ = new BehaviorSubject<void>(undefined);

  private readonly legal = inject(LegalApi);
  private readonly site = inject(SiteApi);
  private readonly slug = String(inject(ActivatedRoute).snapshot.data['slug']);
  private readonly transfer = inject(TransferState);
  private readonly transloco = inject(TranslocoService);
  private readonly server = isPlatformServer(inject(PLATFORM_ID));
  private readonly responseInit = inject(RESPONSE_INIT, { optional: true });
  private readonly document = inject(DOCUMENT);

  private readonly operator = toSignal(
    this.slug === 'legal-notice'
      ? inject(OperatorApi)
          .get()
          .pipe(catchError(() => of(null)))
      : of(null),
    { initialValue: null },
  );
  protected readonly developer = computed(() => {
    const credit = this.operator()?.developer;
    return credit?.company.trim() ? credit : null;
  });
  private readonly lang = toSignal(this.transloco.langChanges$);
  protected readonly headings = computed(() => {
    this.lang();
    const state = this.state();
    return state.kind === 'ready'
      ? [
          ...state.headings,
          ...(this.developer() ? [this.transloco.translate<string>('legal.developerHeading')] : []),
        ]
      : [];
  });

  protected readonly state = toSignal(this.load(), { requireSync: true });

  private load(): Observable<State> {
    // the first request of the browser is the one the server answered
    let handedOver = this.transfer.get(FAILURE, null);

    // the same for the site settings: the server could not read them, so the notice is shown without asking again
    let siteUnavailable = this.transfer.get(SITE_UNAVAILABLE, false);

    this.transfer.remove(FAILURE);
    this.transfer.remove(SITE_UNAVAILABLE);

    return combineLatest([this.transloco.langChanges$, this.retry$]).pipe(
      switchMap(([lang]) => {
        const status = handedOver;
        const skipSite = siteUnavailable;

        handedOver = null;
        siteUnavailable = false;

        return status === null
          ? this.request(isLocale(lang) ? lang : DEFAULT_LOCALE, skipSite)
          : of(failure(status));
      }),
    );
  }

  private request(locale: Locale, skipSite: boolean): Observable<State> {
    const templateNotice$ = skipSite
      ? of(true)
      : this.site.get().pipe(
          map(showsNotice),
          catchError(() => {
            if (this.server) {
              this.transfer.set(SITE_UNAVAILABLE, true);
            }

            return of(true);
          }),
        );

    return forkJoin({
      page: this.legal.page(locale, this.slug),
      templateNotice: templateNotice$,
    }).pipe(
      map(
        ({ page, templateNotice }): State => ({
          kind: 'ready',
          page,
          templateNotice,
          headings: richTextHeadings(page.bodyHtml, this.document),
        }),
      ),
      catchError((error: unknown) => {
        const status = toApiError(error).status;

        if (this.server) {
          this.transfer.set(FAILURE, status);

          // the response of the server render is not "200 OK" for a page that does not exist
          if (status === 404 && this.responseInit !== null) {
            this.responseInit.status = 404;
          } else if (status !== 404) {
            // any other failure is temporary: 503 with Retry-After and no-store, never a cached 200 (issue 1133)
            markUnavailable(this.responseInit);
          }
        }

        return of(failure(status));
      }),
      startWith<State>({ kind: 'loading' }),
    );
  }
}
