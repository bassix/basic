import { NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Injector,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ManagedPagesApi, type PresentedModule, SiteApi } from '@basic/api';
import {
  AccordionItem,
  Badge,
  Button,
  ErrorState,
  injectLocale,
  PageHead,
} from '@basic/components';
import { CommentsApi } from '@basic/contexts/comments/api';
import { NewsletterOffer } from '@basic/contexts/newsletter';
import { type Locale, pageSegments, TOPICS, topicUrl } from '@basic/i18n';
import { FOOTER_OPTIONS, NotFoundPage, administrationSignInAddress } from '@basic/templates';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import {
  catchError,
  firstValueFrom,
  from,
  map,
  mergeMap,
  of,
  switchMap,
  take,
  timeout,
  filter,
  defaultIfEmpty,
} from 'rxjs';

import { StarterDiagram } from '../../starter-pictures/starter-diagram/starter-diagram';
import { type Reading, TOPIC_DIAGRAMS } from '../topic';

interface Result {
  readonly view?: Reading;
  readonly status?: number;
}

@Component({
  selector: 'bx-starter-topic-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AccordionItem,
    Badge,
    Button,
    ErrorState,
    NgTemplateOutlet,
    NotFoundPage,
    PageHead,
    RouterLink,
    StarterDiagram,
    TranslocoPipe,
  ],
  templateUrl: './starter-topic-page.html',
  styleUrl: './starter-topic-page.scss',
})
export class StarterTopicPage {
  public readonly example = input<Reading>();
  protected readonly topics = TOPICS;
  protected readonly diagrams = TOPIC_DIAGRAMS;
  protected readonly topicUrl = topicUrl;
  protected readonly locale = injectLocale();
  protected readonly page = toSignal(
    inject(ActivatedRoute).data.pipe(map(data => data['page'] as Result | undefined)),
  );
  protected readonly view = computed(() => this.example() ?? this.page()?.view);
  private readonly head = viewChild(PageHead);
  private readonly api = inject(SiteApi);
  private readonly texts = inject(TranslocoService);
  private readonly placements = inject(FOOTER_OPTIONS).newsletter?.placements ?? [
    'home',
    'contact',
  ];
  private readonly injector = inject(Injector);
  private readonly pages = inject(ManagedPagesApi);
  private readonly comments = inject(CommentsApi);
  private readonly refreshed = signal<readonly PresentedModule[] | undefined>(undefined);
  protected readonly rows = computed(() => this.refreshed() ?? this.view()?.home?.modules ?? []);
  protected readonly busy = signal(false);
  protected readonly retried = signal(false);

  constructor() {
    afterNextRender(() => this.rendered.set(true));
    const router = inject(Router);
    if (router.navigated && router.currentNavigation()?.trigger === 'imperative') {
      afterNextRender(() => {
        if (!this.example()) this.head()?.focus();
      });
    }
  }

  private active(id: string): boolean {
    return this.rows().some(row => row.id === id && row.state === 'on');
  }

  private readonly rendered = signal(false);
  private readonly blog = rxResource<{ blog?: string; comments?: string }, Locale | undefined>({
    params: () =>
      this.rendered() && this.view()?.id === 'modules' && this.active('blog')
        ? this.locale()
        : undefined,
    stream: ({ params: locale }) =>
      this.pages.resolve(locale, 'blog', 1).pipe(
        switchMap(page => {
          if (page.kind !== 'listing' || page.listing !== 'blog' || page.redirectTo) return of({});
          const blog = page.href;
          if (!this.active('comments') || page.contentModel !== 'v4') return of({ blog });
          return from(page.items).pipe(
            mergeMap(
              post =>
                this.comments.list(post.pageId, locale).pipe(
                  filter(data => data.state !== 'closed' || data.count > 0),
                  map(() => ({ blog, comments: post.path })),
                  catchError(() => of()),
                ),
              2,
            ),
            take(1),
            defaultIfEmpty({ blog }),
          );
        }),
        timeout(4000),
        catchError(() => of({})),
      ),
    defaultValue: {},
  });

  protected destination(row: PresentedModule): string | undefined {
    if (row.state !== 'on') return undefined;
    const locale = this.locale();
    const home = '/' + locale;
    const address = (page: string): string => [home, ...pageSegments(page, locale)].join('/');
    switch (row.id) {
      case 'website':
        return home;
      case 'admin':
        return administrationSignInAddress(locale);
      case 'customers':
        return address('account');
      case 'contact':
        return address('contact');
      case 'pages':
        return address('privacy');
      case 'newsletter':
        if (!untracked(() => this.injector.get(NewsletterOffer)).available()) return undefined;
        if (this.placements.includes('home')) return home + '#newsletter';
        return this.active('contact') && this.placements.includes('contact')
          ? address('contact') + '#newsletter'
          : undefined;
      case 'blog':
      case 'comments': {
        const path = this.blog.value()[row.id];
        return path?.startsWith(home + '/') ? path : undefined;
      }
      default:
        return undefined;
    }
  }

  protected explanation(row: PresentedModule): string {
    if (row.state === 'on') {
      const key = 'topics.fallback.' + row.id;
      return Object.hasOwn(this.texts.getTranslation(this.locale()), key) ? key : '';
    }
    if (!row.prerequisite) return 'topics.' + (row.state === 'off' ? 'activate' : 'install');
    return this.rows().find(item => item.id === row.prerequisite)?.state === 'off'
      ? 'topics.enableFirst'
      : 'topics.needFirst';
  }

  protected name(id?: string): string {
    if (!id) return '';
    const key = 'topics.names.' + id;
    const label: unknown = this.texts.getTranslation(this.locale())[key];
    if (typeof label === 'string') return label;
    const words = id.replace(/[-_]+/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  protected async retry(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const site = await firstValueFrom(this.api.refresh().pipe(timeout(4000)));
      this.refreshed.set(site.home?.modules ?? []);
    } catch {
      this.refreshed.set([]);
    } finally {
      this.busy.set(false);
      this.retried.set(true);
    }
  }
}
