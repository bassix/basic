import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';

export interface Postal {
  name: string;
  company: string;
  street: string;
  line2: string;
  postalCode: string;
  city: string;
  region: string;
  country: string;
  phone: string;
}
export interface Address extends Postal {
  id: string;
  isDefault: boolean;
}
export interface AddressPage {
  items: readonly Address[];
  page: number;
  total: number;
  max: number;
  pages: number;
  version: string;
  successor?: Address;
}
const BASE = '/api/me/addresses';
@Injectable({ providedIn: 'root' })
export class AddressApi {
  private readonly api = inject(ApiClient);
  public list(page: number, user?: string): Observable<AddressPage> {
    return this.api.get(
      user ? '/api/admin/legacy-customers/' + encodeURIComponent(user) + '/addresses' : BASE,
      { page },
      { cache: false },
    );
  }
  public save(version: string, data: Postal, id?: string): Observable<{ id: string }> {
    return id
      ? this.api.patch(BASE + '/' + encodeURIComponent(id), { ...data, version })
      : this.api.post(BASE, { ...data, version });
  }
  public makeDefault(version: string, id: string): Observable<{ id: string }> {
    return this.api.post(BASE + '/' + encodeURIComponent(id) + '/default', { version });
  }
  public remove(version: string, id: string): Observable<void> {
    return this.api.deleteBody(BASE + '/' + encodeURIComponent(id), { version });
  }
}
