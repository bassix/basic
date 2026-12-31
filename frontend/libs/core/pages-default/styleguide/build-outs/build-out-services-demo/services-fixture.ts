import { Injectable } from '@angular/core';
import { type Observable, of } from 'rxjs';

export interface ServiceExample {
  readonly id: string;
  readonly area: string;
  readonly status: string;
}

/** The finite fictional inventory; a provider boundary also lets a failed example recover independently. */
@Injectable()
export class ServicesFixture {
  public load(): Observable<readonly ServiceExample[]> {
    return of([
      { id: 'website', area: 'web', status: 'live' },
      { id: 'newsletter', area: 'web', status: 'planned' },
      { id: 'backups', area: 'operations', status: 'live' },
    ]);
  }
}
