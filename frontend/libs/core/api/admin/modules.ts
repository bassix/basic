import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { ApiClient } from '../api-client';

/** One module of the manifest (R-42-01): what the installation offers and whether it is switched on. */
export interface AdminModule {
  readonly id: string;
  readonly disclosure?: {
    readonly version: string;
    readonly texts: Readonly<Record<string, string>>;
    readonly providers: readonly string[];
  };
  /** Always on; cannot be switched. */
  readonly core: boolean;
  /** Older manifests omit the flag. The descriptor preserves their confirmation rules. */
  readonly deletionRequiresPassword?: boolean;
  /** False for a module the build left out of this installation. */
  readonly available: boolean;
  readonly active: boolean;
  readonly requires?: readonly string[];
  readonly default: boolean;
  /** `project`: a module of the build-out (R-42-13). */
  readonly origin: 'starter' | 'project';
}

export interface ModuleData {
  readonly total: number;
  readonly active: boolean;
  readonly counts: Readonly<Record<string, number>>;
}

export interface ModuleDeletion {
  readonly name: string;
  readonly active: boolean;
  readonly total: number;
  readonly password?: string;
}

export abstract class ModulesAdminApi {
  public abstract data(id: string): Observable<ModuleData>;
  public abstract eraseData(
    id: string,
    confirmation: ModuleDeletion,
  ): Observable<{ queued: boolean }>;
  public abstract list(): Observable<readonly AdminModule[]>;
  /** Switches a module and answers the whole list as it is afterwards. */
  public abstract switch(
    id: string,
    active: boolean,
    cascade?: boolean,
    disclosureVersion?: string,
  ): Observable<readonly AdminModule[]>;
}

@Injectable()
export class HttpModulesAdminApi extends ModulesAdminApi {
  private readonly api = inject(ApiClient);

  public data(id: string): Observable<ModuleData> {
    return this.api.get<ModuleData>(
      `/api/admin/modules/${encodeURIComponent(id)}/data`,
      {},
      { cache: false },
    );
  }

  public eraseData(id: string, confirmation: ModuleDeletion): Observable<{ queued: boolean }> {
    return this.api.post<{ queued: boolean }>(
      `/api/admin/modules/${encodeURIComponent(id)}/data`,
      confirmation,
      {
        handleForbidden: true,
      },
    );
  }

  public list(): Observable<readonly AdminModule[]> {
    return this.api.get<readonly AdminModule[]>('/api/admin/modules', {}, { cache: false });
  }

  public switch(
    id: string,
    active: boolean,
    cascade?: boolean,
    disclosureVersion?: string,
  ): Observable<readonly AdminModule[]> {
    return this.api.put<readonly AdminModule[]>(
      `/api/admin/modules/${encodeURIComponent(id)}`,
      {
        active,
        confirmed: true,
        ...(!active && cascade ? { cascade: true } : {}),
        ...((id === 'comments' || disclosureVersion) && active ? { confirmPrivacy: true } : {}),
        ...(active && disclosureVersion ? { disclosureVersion } : {}),
      },
      { handleForbidden: true },
    );
  }
}
