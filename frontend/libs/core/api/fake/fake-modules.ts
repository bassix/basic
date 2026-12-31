import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { type AdminModule, type ModuleData, ModulesAdminApi } from '../admin/modules';
import { ApiError } from '../api-error';

import { FAKE_API_MARKER, FAKE_API_OPTIONS, fakeFailure, fakeResponse } from './fake-api';

const starter = (id: string, state: Partial<AdminModule> = {}): AdminModule => ({
  id,
  core: false,
  available: true,
  active: true,
  default: true,
  origin: 'starter',
  ...state,
});

/** The starter manifest plus one module of a build-out that is still off. */
export const FAKE_MODULES: readonly AdminModule[] = [
  starter('website', { core: true }),
  starter('admin', { core: true }),
  starter('customers', { active: false, default: false }),
  starter('contact'),
  starter('pages', { core: true }),
  starter('blog'),
  starter('comments', { available: false, active: false, default: false }),
  starter('media', { core: true }),
  starter('newsletter'),
  starter('statistics'),
  starter('project_services', { active: false, default: false, origin: 'project' }),
];

/** The fake module list (R-32-23): a switch changes it for the session, as the backend does for the installation. */
@Injectable()
export class FakeModulesAdminApi extends ModulesAdminApi {
  public readonly source = FAKE_API_MARKER;
  private readonly options = inject(FAKE_API_OPTIONS);
  private modules = FAKE_MODULES;

  public data(id: string): Observable<ModuleData> {
    const active = this.modules.some(module => module.id === id && module.active);
    return fakeResponse({ total: 0, active, counts: {} }, this.options);
  }

  public eraseData(): Observable<{ queued: boolean }> {
    return fakeFailure(new ApiError(409), this.options);
  }

  public list(): Observable<readonly AdminModule[]> {
    return fakeResponse(this.modules, this.options);
  }

  public switch(id: string, active: boolean): Observable<readonly AdminModule[]> {
    const module = this.modules.find(item => item.id === id);

    if (module === undefined || !module.available || module.core) {
      return fakeFailure(new ApiError(module?.core === true ? 409 : 404), this.options);
    }

    this.modules = this.modules.map(item => (item.id === id ? { ...item, active } : item));

    return fakeResponse(this.modules, this.options);
  }
}
