import { Injectable, signal } from '@angular/core';
import { type AdminModule } from '@basic/api';
import { type Observable, of } from 'rxjs';

/** A local substitute for the switch endpoint. It never uses an HTTP client or writes configuration. */
@Injectable()
export class ModuleFixture {
  public readonly active = signal(false);
  public switch(_id: string, active: boolean): Observable<readonly AdminModule[]> {
    this.active.set(active);
    return of([
      {
        id: 'project_services',
        core: false,
        available: true,
        active,
        default: false,
        origin: 'project',
      },
    ]);
  }
}
