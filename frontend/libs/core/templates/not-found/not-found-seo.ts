import { Injectable, computed, signal } from '@angular/core';

/** Shared metadata for every public not-found response, independent of the visible page sentence. */
export const NOT_FOUND_SEO = {
  titleKey: 'error.notFound.title',
  descriptionKey: 'error.notFound.description',
  indexable: false,
} as const;

/** A rendered fallback supersedes route metadata, including a legal page that fails after navigation. */
@Injectable({ providedIn: 'root' })
export class NotFoundMetadata {
  private readonly rendered = signal(0);
  public readonly active = computed(() => this.rendered() > 0);

  public register(): () => void {
    this.rendered.update(count => count + 1);
    return () => this.rendered.update(count => count - 1);
  }
}
