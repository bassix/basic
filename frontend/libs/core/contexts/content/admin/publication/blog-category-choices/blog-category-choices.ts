import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { Button, Checkbox, EmptyState, FormFieldWrapper, Input } from '@basic/components';
import { type AdminBlogTerm } from '@basic/contexts/blog/api';
import { type Locale } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { taxonomyName, taxonomyPathName, taxonomyTree } from '../taxonomy-data';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, Checkbox, EmptyState, FormFieldWrapper, Input, NgTemplateOutlet, TranslocoPipe],
  selector: 'bx-blog-category-choices',
  templateUrl: './blog-category-choices.html',
  styleUrl: './blog-category-choices.scss',
})
export class BlogCategoryChoices {
  public readonly items = input.required<readonly AdminBlogTerm[]>();
  public readonly selected = input.required<readonly string[]>();
  public readonly locale = input.required<Locale>();
  public readonly disabled = input(false);
  public readonly changed = output<{ readonly id: string; readonly checked: boolean }>();
  protected readonly query = signal('');
  protected readonly tree = computed(() =>
    taxonomyTree(
      this.items().filter(term => term.trashed !== true),
      this.query(),
      this.locale(),
    ),
  );
  protected readonly retainedTrash = computed(() =>
    this.items().filter(term => term.trashed === true && this.selected().includes(term.id)),
  );
  private readonly multipleRoots = computed(
    () => new Set(this.items().map(item => item.rootKey ?? 'blog:categories')).size > 1,
  );
  protected name(term: AdminBlogTerm): string {
    if (this.multipleRoots()) {
      const label =
        term.rootLabels?.[this.locale()] ??
        term.rootLabels?.en ??
        Object.values(term.rootLabels ?? {})[0];
      const path = taxonomyPathName(term, this.items(), this.locale());
      return label ? `${label} / ${path}` : path;
    }
    return taxonomyName(term, this.locale());
  }
  protected choose(id: string, checked: boolean): void {
    if (!this.disabled()) this.changed.emit({ id, checked });
  }
}
