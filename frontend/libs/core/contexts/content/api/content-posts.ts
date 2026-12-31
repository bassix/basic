import { Injectable } from '@angular/core';
import { type Observable, of } from 'rxjs';

import { contentPageView, type PublishedContentPage } from './content-pages';
import { type ManagedContentPage } from './managed-pages';

/** Match the lexical name/id tie breakers of v3 ListingTags. */
function compareText(left: string, right: string): number {
  return left === right ? 0 : left < right ? -1 : 1;
}

/** V4 wire reads adapt to the existing public listing; v3 never enters this service. */
@Injectable({ providedIn: 'root' })
export class ContentPostsApi {
  public listing(page: PublishedContentPage): Observable<ManagedContentPage> {
    const base = page.href.replace(/\/(category|tag)\/.+$/, '');
    const terms = (page.topics ?? []).map(item => ({
      ...item,
      href: `${base}/${item.kind}/${item.path}`,
    }));
    const selected = terms.find(item => item.href === page.href);
    const view = contentPageView(page) as ManagedContentPage;
    return of({
      ...view,
      name: selected
        ? (page.breadcrumbs.find(step => step.path === base)?.name ?? page.title)
        : page.title,
      tags: terms
        .filter(item => item.kind === 'tag')
        .sort(
          (a, b) => b.count - a.count || compareText(a.name, b.name) || compareText(a.id, b.id),
        ),
      tag: selected ? { ...selected, alternates: page.tag?.alternates ?? [] } : null,
      feedPath: `${base}/feed.xml`,
    });
  }
}
