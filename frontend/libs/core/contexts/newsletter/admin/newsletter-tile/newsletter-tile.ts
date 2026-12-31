import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { toApiError } from '@basic/api';
import { catchError, map, type Observable, of } from 'rxjs';

import { AdminMailTile } from '../../../../features/admin-dashboard/admin-mail-tile/admin-mail-tile';
import { NewsletterListsApi } from '../../api';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminMailTile],
  selector: 'bx-newsletter-tile',
  styleUrl: './newsletter-tile.scss',
  template: '<bx-admin-mail-tile [offer]="offer" />',
})
export class NewsletterTile {
  private readonly newsletter = inject(NewsletterListsApi);
  protected readonly offer = (): Observable<boolean | null> =>
    this.newsletter.overview().pipe(
      map(response => response.lists.some(list => list.public)),
      catchError((error: unknown) => of(toApiError(error).status === 404 ? false : null)),
    );
}
