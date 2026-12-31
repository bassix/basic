import { Injectable, inject } from '@angular/core';
import { type Observable, shareReplay } from 'rxjs';

import { ApiClient } from '../../../api/api-client';
import { type ContactKind, type MaskedContact } from '../../../api/masked-contact';

/** The postal address of the operator: public plain text (R-95-05a). */
export interface OperatorAddress {
  readonly street: string;
  readonly houseNumber: string;
  readonly addressSuffix: string | null;
  readonly postalCode: string;
  readonly city: string;
  readonly region: string | null;
  readonly countryCode: string;
}

/** Optional agency credit. Contacts stay masked through SSR and transfer state. */
export interface OperatorDeveloper {
  readonly company: string;
  readonly street: string | null;
  readonly postalCode: string | null;
  readonly city: string | null;
  readonly countryCode: string | null;
  readonly phone: MaskedContact | null;
  readonly email: MaskedContact | null;
  readonly url: string | null;
}

/**
 * The part of `GET /api/operator` the public pages use. A contact kind the operator has made public carries its masked
 * value, an unset kind is omitted; the address and the website are plain text.
 */
export interface OperatorPublic {
  readonly developer?: OperatorDeveloper | null;
  readonly legalName: string;
  readonly tradeName: string | null;
  readonly contactPerson?: string | null;
  readonly responsiblePerson?: string | null;
  readonly address?: OperatorAddress;
  readonly contacts: Readonly<Partial<Record<ContactKind, MaskedContact>>>;
  readonly website?: string | null;
}

/** The name the pages show for the operator: the trade name when there is one, otherwise the legal name. */
export function operatorName(operator: OperatorPublic): string {
  return operator.tradeName?.trim() ? operator.tradeName : operator.legalName;
}

/**
 * `GET /api/operator`: part of the server render, so it travels in the transfer cache and is not asked for twice. The
 * footer and every contact link read it, so one answer is shared by all of them (a failed answer is not kept).
 */
@Injectable({ providedIn: 'root' })
export class OperatorApi {
  private readonly api = inject(ApiClient);
  private readonly operator = this.api
    .get<OperatorPublic>('/api/operator')
    .pipe(shareReplay({ bufferSize: 1, refCount: false }));

  public get(): Observable<OperatorPublic> {
    return this.operator;
  }
}
