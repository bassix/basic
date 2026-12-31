import { Injectable } from '@angular/core';
import { type Observable, of, throwError } from 'rxjs';

import { ApiError } from '../../../../api/api-error';
import {
  type ListDraft,
  type ListsOverview,
  type NewsletterListRow,
  NewsletterListsApi,
  type NewsletterSegmentRow,
  type SegmentDraft,
} from '../newsletter-lists';

@Injectable()
export class FakeNewsletterListsApi extends NewsletterListsApi {
  private lists: NewsletterListRow[] = [
    {
      id: '018f0000-0000-7000-8000-0000000000a1',
      key: 'news',
      names: { en: 'News', de: 'Neuigkeiten' },
      public: true,
      members: 12,
      confirmed: 9,
    },
    {
      id: '018f0000-0000-7000-8000-0000000000a2',
      key: 'offers',
      names: {
        en: 'Offers and seasonal campaigns',
        de: 'Angebote und Rabattaktionen',
      },
      public: true,
      members: 21,
      confirmed: 17,
    },
    {
      id: '018f0000-0000-7000-8000-0000000000a3',
      key: 'events',
      names: { en: 'Events', de: 'Veranstaltungen' },
      public: false,
      members: 8,
      confirmed: 6,
    },
    ...[
      ['products', 'Product updates', 'Produktneuigkeiten'],
      ['partners', 'Partner programme', 'Partnerprogramm'],
      ['culture', 'Culture, cafés and exhibitions', 'Kultur, Cafés und Ausstellungen'],
      ['research', 'Research reports', 'Forschungsberichte'],
      [
        'community',
        'Community news for international partners, local organisers and volunteer networks',
        'Neuigkeiten für internationale Partner, örtliche Veranstalter und Ehrenamtliche',
      ],
    ].map(([key = '', en = '', de = ''], index) => ({
      id: `demo-list-${index}`,
      key,
      names: { en, de },
      public: index % 2 === 0,
      members: 248 + index * 31,
      confirmed: 210 + index * 29,
    })),
  ];
  private segments: NewsletterSegmentRow[] = [
    {
      id: 'demo-segment-de',
      name: 'German-speaking readers',
      criteria: { locale: 'de' },
      confirmed: 87,
    },
    {
      id: 'demo-segment-form',
      name: 'New sign-ups in November',
      criteria: { source: 'form', from: '2026-11-01', to: '2026-11-30' },
      confirmed: 24,
    },
    {
      id: 'demo-segment-import',
      name: 'Imported event guests',
      criteria: {
        source: 'import',
        list: '018f0000-0000-7000-8000-0000000000a3',
      },
      confirmed: 6,
    },
    {
      id: 'demo-segment-long',
      name: 'French-speaking community members and international partners signed up since January',
      criteria: { locale: 'fr', list: 'demo-list-4', from: '2026-01-01' },
      confirmed: 32,
    },
  ];
  private next = 1;

  public overview(): Observable<ListsOverview> {
    return of({ lists: this.lists, segments: this.segments });
  }

  public saveList(id: string | null, draft: ListDraft): Observable<NewsletterListRow> {
    if (this.lists.some(list => list.key === draft.key && list.id !== id)) {
      return throwError(() => new ApiError(409, { code: 'name_conflict' }));
    }
    const known = this.lists.find(list => list.id === id);
    const row = {
      ...draft,
      id: id ?? `list-${this.next++}`,
      members: known?.members ?? 0,
      confirmed: known?.confirmed ?? 0,
    };
    this.lists = known
      ? this.lists.map(list => (list.id === id ? row : list))
      : [...this.lists, row];
    return of(row);
  }

  public deleteList(id: string): Observable<void> {
    // Include an in-use list to exercise the same refusal as the live row endpoint.
    if (id === '018f0000-0000-7000-8000-0000000000a1')
      return throwError(() => new ApiError(409, { code: 'in_use' }));
    this.lists = this.lists.filter(list => list.id !== id);
    return of(undefined);
  }

  public saveSegment(id: string | null, draft: SegmentDraft): Observable<NewsletterSegmentRow> {
    const row = { ...draft, id: id ?? `segment-${this.next++}`, confirmed: 3 };
    this.segments = id ? this.segments.map(s => (s.id === id ? row : s)) : [...this.segments, row];
    return of(row);
  }

  public deleteSegment(id: string): Observable<void> {
    this.segments = this.segments.filter(segment => segment.id !== id);
    return of(undefined);
  }
}
