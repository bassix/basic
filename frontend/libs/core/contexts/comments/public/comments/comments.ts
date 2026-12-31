import { DOCUMENT, NgTemplateOutlet, isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  PLATFORM_ID,
  TransferState,
  afterEveryRender,
  computed,
  effect,
  inject,
  input,
  makeStateKey,
  signal,
  untracked,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { PublicModuleState, toApiError } from '@basic/api';
import {
  Button,
  ErrorState,
  Pagination,
  Skeleton,
  UniqueId,
  injectLocale,
} from '@basic/components';
import { CommentsApi, type CommentPage } from '@basic/contexts/comments/api';
import { pageSegments } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';
import { catchError, map, of, tap, throwError } from 'rxjs';

import { signInAddress } from '../../../../templates/public-shell/account-addresses';
import { AccountState } from '../../../../templates/public-shell/account-state';
import { Comment } from '../comment/comment';
import { CommentDraft } from '../comment-draft';
import { GuestCommentForm } from '../guest-comment-form/guest-comment-form';

/** Public threads can be transferred; the draft and account state exist only after hydration. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-comments',
  host: { '[class.visible]': 'visible()' },
  imports: [
    Button,
    Comment,
    ErrorState,
    GuestCommentForm,
    NgTemplateOutlet,
    Pagination,
    RouterLink,
    Skeleton,
    TranslocoPipe,
  ],
  providers: [CommentDraft],
  templateUrl: './comments.html',
  styleUrl: './comments.scss',
})
export class Comments {
  public readonly post = input.required<string>();
  protected readonly headingId = inject(UniqueId).next('comments-heading');
  protected readonly active = toSignal(inject(PublicModuleState).publicActive('comments'), {
    initialValue: false,
  });
  protected readonly contactActive = toSignal(inject(PublicModuleState).publicActive('contact'), {
    initialValue: false,
  });
  protected readonly account = inject(AccountState);
  protected readonly draft = inject(CommentDraft);
  protected readonly locale = injectLocale();
  protected readonly login = computed(() => signInAddress(this.locale()));
  protected readonly report = computed(() => [
    '/',
    this.locale(),
    ...pageSegments('contact', this.locale()),
  ]);
  private readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  private readonly api = inject(CommentsApi);
  private readonly transfer = inject(TransferState);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly pageKey = computed(() =>
    makeStateKey<CommentPage | undefined>(
      `comments:${this.post()}:${this.locale()}:${this.page()}`,
    ),
  );
  /** Deferred hydration may happen after Angular's HTTP transfer cache has expired. Only the public DTO is kept. */
  private readonly servedPage = computed(() =>
    this.browser ? this.transfer.get(this.pageKey(), undefined) : undefined,
  );
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);
  protected readonly replyTo = signal<string | undefined>(undefined);
  private trigger: HTMLElement | null = null;
  private readonly focusRequest = signal<'form' | 'trigger' | 'heading' | null>(null);
  protected readonly loaded = rxResource({
    params: () =>
      this.active() ? { post: this.post(), locale: this.locale(), page: this.page() } : undefined,
    stream: ({ params }) => {
      const served = this.servedPage();
      const key = this.pageKey();
      if (served && this.transfer.hasKey(key)) {
        this.transfer.remove(key);
        return of(served);
      }
      return this.api.list(params.post, params.locale, params.page).pipe(
        // Preserve the approved empty-page recovery; only a successful first page proves this is a paging 404.
        catchError((error: unknown) => {
          if (params.page === 1 || toApiError(error).status !== 404) return throwError(() => error);
          return this.api.list(params.post, params.locale, 1).pipe(
            map(first => {
              if (params.page <= first.pages) throw error;
              return { ...first, page: params.page, items: [] };
            }),
          );
        }),
        tap(page => {
          if (!this.browser) this.transfer.set(key, page);
        }),
      );
    },
  });
  protected readonly pageData = computed(() =>
    this.loaded.error() ? undefined : (this.loaded.value() ?? this.servedPage()),
  );
  protected readonly state = computed(() => {
    const outcome = this.draft.outcome();
    return outcome === 'closed' ? 'closed' : this.pageData()?.state;
  });
  protected readonly staff = computed(
    () => this.account.ready() && this.account.permissions().includes('comments.moderate'),
  );
  protected readonly customer = computed(() => this.account.ready() && this.account.customer());
  protected readonly writable = computed(
    () => this.state() === 'open' || (this.state() === 'customers' && this.customer()),
  );
  protected readonly visible = computed(
    () =>
      this.active() &&
      this.draft.outcome() !== 'off' &&
      (this.loaded.error() !== undefined ||
        this.state() !== 'closed' ||
        this.draft.outcome() === 'closed' ||
        (this.pageData()?.count ?? 0) > 0),
  );

  constructor() {
    effect(() => {
      if (this.draft.outcome() === 'done') this.replyTo.set(undefined);
    });
    effect(() => {
      this.active();
      this.post();
      this.locale();
      this.query();
      untracked(() => {
        this.replyTo.set(undefined);
        this.draft.reset();
      });
    });
    let previousPage = this.page();
    effect(() => {
      const current = this.page();
      if (current !== previousPage) this.focusRequest.set('heading');
      previousPage = current;
    });
    afterEveryRender(() => {
      const request = this.focusRequest();
      const ready = this.account.ready();
      if (request === 'form' && ready) {
        const first = this.host.nativeElement.querySelector<HTMLInputElement>(
          'bx-guest-comment-form input[name="name"], bx-guest-comment-form textarea',
        );
        if (first) {
          first.focus();
          this.focusRequest.set(null);
        }
      } else if (request === 'trigger') {
        this.trigger?.focus();
        this.focusRequest.set(null);
      } else if (request === 'heading' && !this.loaded.isLoading()) {
        const heading = this.host.nativeElement.querySelector<HTMLElement>('h2');
        if (heading) {
          heading.focus();
          this.focusRequest.set(null);
        }
      }
    });
  }

  private page(): number {
    const given = this.query().get('comments') ?? '1';
    return /^[1-9]\d{0,5}$/.test(given) ? Number(given) : 1;
  }

  protected reply(id: string, event: Event): void {
    if (this.draft.outcome() === 'done') this.draft.reset();
    this.trigger = (event.currentTarget as HTMLElement).querySelector('button');
    this.replyTo.set(id);
    this.focusRequest.set('form');
  }

  protected cancel(): void {
    this.replyTo.set(undefined);
    this.focusRequest.set('trigger');
  }

  protected signIn(): void {
    this.document.defaultView?.location.assign(this.login());
  }
}
