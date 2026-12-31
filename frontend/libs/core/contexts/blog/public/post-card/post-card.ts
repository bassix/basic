import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Chip, injectLocale } from '@basic/components';
import { type PublicPostTag, type PublicTeaserMedia } from '@basic/contexts/blog/api';
import { formatTimestamp } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { BlogTeaser } from '../blog-teaser';
import { moreTopicsLabelKey, orderedTopics } from '../managed-topics';

/**
 * Public listing card, shared with build-out post previews.
 * The title link covers the card; topics remain separate links.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BlogTeaser, Chip, RouterLink, TranslocoPipe],
  selector: 'bx-post-card',
  host: {
    class: 'post-card stretched-link',
    role: 'article',
    '[attr.data-view]': "view() === 'list' ? 'list' : null",
    '[attr.data-surface]': "surface() === 'filled' ? 'filled' : null",
    '[attr.data-padding]': "padding() === 'spacious' ? 'spacious' : null",
    '[attr.data-excerpt]': "excerptTone() === 'secondary' ? 'secondary' : null",
    '[attr.data-date-style]': "dateStyle() === 'mono-accent' ? 'mono-accent' : null",
  },
  templateUrl: './post-card.html',
  styleUrl: './post-card.scss',
})
export class PostCard {
  public readonly heading = input.required<string>();
  public readonly href = input.required<string>();
  public readonly excerpt = input('');
  public readonly publishedAt = input<string | null>(null);
  public readonly media = input<PublicTeaserMedia | null>(null);
  public readonly tags = input<readonly PublicPostTag[]>([]);
  public readonly currentTopic = input<string>();
  public readonly view = input<'grid' | 'list'>('grid');
  public readonly surface = input<'default' | 'filled'>('default');
  public readonly padding = input<'default' | 'spacious'>('default');
  public readonly excerptTone = input<'default' | 'secondary'>('default');
  public readonly dateStyle = input<'default' | 'mono-accent'>('default');

  private readonly locale = injectLocale();
  protected readonly topics = computed(() =>
    orderedTopics(this.tags(), this.locale(), this.currentTopic()),
  );
  protected readonly date = computed(() => {
    const date = this.publishedAt();
    return date ? formatTimestamp(date, this.locale(), 'date') : '';
  });
  protected readonly moreTopicsKey = computed(() =>
    moreTopicsLabelKey(this.topics().length - 3, this.locale()),
  );
}
