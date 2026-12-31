import { Injectable } from '@angular/core';

/**
 * Hands out ids for labels and descriptions. The counter lives in the root injector, so it starts at zero for every
 * server request and for every browser page, and the server and the browser create the same ids in the same order.
 */
@Injectable({ providedIn: 'root' })
export class UniqueId {
  private count = 0;

  public next(prefix: string): string {
    this.count += 1;

    return `${prefix}-${this.count}`;
  }
}
