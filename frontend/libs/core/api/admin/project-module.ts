import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { type ApiParams, ApiClient } from '../api-client';

const NAME = /^[a-z][a-z0-9]{0,23}$/;
const ROOT = '/api/admin/project';

/**
 * The API of a build-out's own module (R-42-13). Its pages read and write below `/api/admin/project/<name>` through
 * this client: no address is written by hand, and none can leave the module (a `..` segment is refused).
 */
@Injectable({ providedIn: 'root' })
export class ProjectModuleApi {
  private readonly api = inject(ApiClient);

  public get<T>(
    module: string,
    segments: readonly string[] = [],
    params: ApiParams = {},
  ): Observable<T> {
    return this.api.get<T>(this.address(module, segments), params, { cache: false });
  }

  public post<T>(module: string, segments: readonly string[], body: unknown): Observable<T> {
    return this.api.post<T>(this.address(module, segments), body);
  }

  public put<T>(module: string, segments: readonly string[], body: unknown): Observable<T> {
    return this.api.put<T>(this.address(module, segments), body);
  }

  public delete(module: string, segments: readonly string[]): Observable<void> {
    return this.api.delete(this.address(module, segments));
  }

  private address(module: string, segments: readonly string[]): string {
    const leaves = segments.some(segment => segment === '' || segment === '.' || segment === '..');

    if (!NAME.test(module) || leaves) {
      throw new Error('A project module requests only below its own API prefix.');
    }

    return [ROOT, module, ...segments.map(encodeURIComponent)].join('/');
  }
}
