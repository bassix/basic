import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { afterNextRender, Injectable, inject, PLATFORM_ID, signal } from '@angular/core';

export type ListingViewName = 'grid' | 'list';

/** Browser storage key of the visitor's choice; the script in `index.html` reads it before the first paint. */
export const LISTING_VIEW_KEY = 'bx_listing_view';
/** Attribute on the root element that carries the choice for the styles (set before the first paint). */
export const LISTING_VIEW_ATTRIBUTE = 'data-listing';

export function listingViewName(value: unknown): ListingViewName | null {
  return value === 'list' || value === 'grid' ? value : null;
}

/**
 * The visitor's choice between the list and the grid layout of the Blog and News listings. The server renders the
 * site default (`blog.view`, else grid) and knows no choice; the remembered choice is read in the browser after
 * hydration. Browser storage is optional: when it is blocked the choice holds for this visit only. The root attribute
 * lets the styles apply the remembered choice before the first paint, so hydration does not move the layout.
 */
@Injectable({ providedIn: 'root' })
export class ListingViewPreference {
  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly stored = signal<ListingViewName | null>(null);

  /** The visitor's choice, `null` while there is none (or on the server). */
  public readonly choice = this.stored.asReadonly();

  constructor() {
    if (this.browser) {
      afterNextRender(() => {
        const found = this.read();

        if (found !== null) {
          this.stored.set(found);
          this.document.documentElement.setAttribute(LISTING_VIEW_ATTRIBUTE, found);
        }
      });
    }
  }

  public set(view: ListingViewName): void {
    this.stored.set(view);
    this.document.documentElement.setAttribute(LISTING_VIEW_ATTRIBUTE, view);
    try {
      this.document.defaultView?.localStorage.setItem(LISTING_VIEW_KEY, view);
    } catch {
      /* Storage is optional: the choice holds for this visit. */
    }
  }

  private read(): ListingViewName | null {
    try {
      return listingViewName(this.document.defaultView?.localStorage.getItem(LISTING_VIEW_KEY));
    } catch {
      return null;
    }
  }
}
