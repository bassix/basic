import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { PublicModuleState } from '@basic/api';
import {
  BlockRegistry,
  Blocks,
  blockWide,
  Chip,
  ContactCta,
  EmptyState,
  ErrorState,
  headPictureSizes,
  injectLocale,
  injectPageFrame,
  PageCard,
  PageHead,
  Pagination,
  type PublicBlock,
  RichText,
  showsClosing,
} from '@basic/components';
import { type BlogDetail, type PublicPostTag } from '@basic/contexts/blog/api';
import { Comments } from '@basic/contexts/comments';
import { NewsletterSection } from '@basic/contexts/newsletter';
import { DEFAULT_LOCALE, formatTimestamp } from '@basic/i18n';
import { FOOTER_OPTIONS, NotFoundPage } from '@basic/templates';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { map } from 'rxjs';

import { type ManagedView } from '../module';

import { BlogTeaser } from './blog-teaser';
import { ListingViewPreference } from './listing-view';
import { filterTopics, orderedTopics } from './managed-topics';
import { PostCard } from './post-card/post-card';
import { ViewSwitch } from './view-switch';

import layoutTokens from '#layout-tokens';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-managed-page',
  imports: [
    Chip,
    NewsletterSection,
    Comments,
    NgTemplateOutlet,
    TranslocoPipe,
    Blocks,
    ContactCta,
    EmptyState,
    ErrorState,
    PageCard,
    PageHead,
    Pagination,
    PostCard,
    RichText,
    BlogTeaser,
    NotFoundPage,
    ViewSwitch,
  ],
  templateUrl: './managed-page.html',
  styleUrls: ['./managed-page.scss', './managed-page-listing.scss'],
})
export class ManagedPage {
  protected readonly commentsActive = toSignal(inject(PublicModuleState).publicActive('comments'), {
    initialValue: false,
  });
  protected readonly newsletter = (
    inject(FOOTER_OPTIONS).newsletter?.placements ?? ['home', 'contact']
  ).includes('home');
  protected readonly view = toSignal(
    inject(ActivatedRoute).data.pipe(map(data => data['page'] as ManagedView)),
    { requireSync: true },
  );
  protected readonly atHome = toSignal(
    inject(ActivatedRoute).url.pipe(map(segments => segments.length === 0)),
  );
  protected readonly preference = inject(ListingViewPreference);
  /** The visitor's choice wins over the site default (`blog.view`, else grid). */
  protected readonly display = computed(
    () => this.preference.choice() ?? this.view().display ?? 'grid',
  );
  protected readonly frameOptions = injectPageFrame();
  protected readonly listingClosingVisible = computed(() =>
    showsClosing(this.frameOptions.closing, this.view().data?.tag ? 'topic' : 'listing'),
  );
  /** The `sizes` of the head picture from its place (below, or beside the title with its column span). */
  protected readonly headSizes = computed(() => {
    const head = this.frameOptions.head;

    return headPictureSizes(
      head?.media === 'beside' ? 'beside' : 'below',
      head?.mediaSpan ?? 6,
      layoutTokens,
      head?.mediaBreakpoint ?? 'md',
    );
  });
  protected readonly listingHref = computed(() => {
    const page = this.view().data;
    const href = page?.href ?? '';
    return page?.tag ? href.replace(/\?.*$/, '').replace(/\/(category|tag)\/.+$/, '') : href;
  });
  protected readonly filters = computed(() => {
    const page = this.view().data;
    const tags = page?.tags ?? [];
    const selected = page?.tag ?? null;
    const mobile = new Set(filterTopics(tags, selected, 6).map(tag => tag.id));
    return filterTopics(tags, selected, 12).map(tag => ({ tag, mobile: mobile.has(tag.id) }));
  });
  protected topics(tags: readonly PublicPostTag[] = []): readonly PublicPostTag[] {
    return orderedTopics(tags, this.locale());
  }
  protected articleTopics(post: BlogDetail): readonly PublicPostTag[] {
    return this.topics([
      ...(post.categories ?? []).map(category => ({ ...category, href: category.href ?? null })),
      ...(post.tags ?? []),
    ]);
  }
  private readonly registry = inject(BlockRegistry);
  private readonly transloco = inject(TranslocoService);
  private readonly locale = injectLocale();
  private readonly trail = (): readonly { readonly label: string; readonly href: string }[] =>
    (this.view().data?.breadcrumbs ?? []).map(row => ({ label: row.name, href: row.path }));
  /** The trail; with the project option `head.breadcrumbHome` it starts at the home page. */
  protected readonly crumbs = (): readonly { readonly label: string; readonly href: string }[] => {
    const page = this.view().data;
    const trail =
      page?.tag && page.breadcrumbs.at(-1)?.path !== page.tag.href
        ? [...this.trail(), { label: page.tag.name, href: page.tag.href }]
        : this.trail();
    const home = `/${this.locale()}`;

    return this.frameOptions.head?.breadcrumbHome && trail[0]?.href !== home
      ? [{ label: this.transloco.translate('shell.home'), href: home }, ...trail]
      : trail;
  };
  /** The line above the heading, only with the project option `head.eyebrow`: a text or the parent section. */
  protected readonly eyebrow = (): string => {
    const page = this.view().data;
    if (page?.contentModel === 'v4' && page.eyebrow) return page.eyebrow;
    const option = this.frameOptions.head?.eyebrow;

    if (option === undefined) {
      return '';
    }

    if (option === 'parent') {
      return page?.parentName ?? this.trail().at(-2)?.label ?? '';
    }

    return option === 'section'
      ? (this.trail().find(row => row.href !== `/${this.locale()}`)?.label ?? '')
      : this.transloco.translate(option.key);
  };
  /** Whether an introduction holds a wide block; without one it keeps its column on the content edge. */
  protected hasWide(blocks: readonly PublicBlock[]): boolean {
    return blocks.some(blockWide);
  }
  /** Whether a block is wide or its type declares a frame, so the page lets the blocks span it. */
  protected spans(blocks: readonly PublicBlock[]): boolean {
    return blocks.some(block => {
      const span = this.registry.frame(block.type)?.span;

      return blockWide(block) || (span !== undefined && span !== 'head');
    });
  }
  /** The blocks of types that sit in the head of the page (`{ span: 'head' }`), such as its action buttons. */
  protected headBlocks(blocks: readonly PublicBlock[]): readonly PublicBlock[] {
    return blocks.filter(block => this.registry.frame(block.type)?.span === 'head');
  }
  /** The blocks of the body: every block that does not sit in the head. */
  protected bodyBlocks(blocks: readonly PublicBlock[]): readonly PublicBlock[] {
    return blocks.filter(block => this.registry.frame(block.type)?.span !== 'head');
  }
  protected date(value: string | null): string {
    return value ? formatTimestamp(value, this.view().data?.locale ?? DEFAULT_LOCALE, 'date') : '';
  }
}
