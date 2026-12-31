import { TestBed } from '@angular/core/testing';
import { HttpNewsletterListsApi, NewsletterApi } from '@basic/contexts/newsletter/api';
import { type Observable, of } from 'rxjs';

export const newsletterApi = {
  publicLists: jest.fn(() =>
    of({ available: true, lists: [{ id: 'l1', key: 'news', names: { en: 'News' } }] }),
  ),
  token: jest.fn(() => of(null)),
};

export const newsletterProvider = { provide: NewsletterApi, useValue: newsletterApi };

export function newsletterBulkCalls(): ((handleForbidden: boolean) => Observable<void>)[] {
  const lists = TestBed.runInInjectionContext(() => new HttpNewsletterListsApi());
  return [
    (handleForbidden: boolean) => lists.deleteList('one', { handleForbidden }),
    (handleForbidden: boolean) => lists.deleteSegment('one', { handleForbidden }),
  ];
}
