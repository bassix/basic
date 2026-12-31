import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';
import { type LegalContent } from '../legal';
import { type OperatorPublic } from '../operator';

/** The legal forms of the rule matrix (`config/operator-rules.yaml`, 92 "Data contract Site"). */
export const OPERATOR_LEGAL_FORMS = [
  'sole_proprietor',
  'gbr',
  'partg',
  'ohg',
  'kg',
  'gmbh',
  'ug',
  'gmbh_co_kg',
  'ag',
  'se',
  'eg',
  'ev',
  'other',
] as const;
export type OperatorLegalForm = (typeof OPERATOR_LEGAL_FORMS)[number];

export const OPERATOR_OFFERINGS = ['company', 'freelance', 'editorial'] as const;
export type OperatorOffering = (typeof OPERATOR_OFFERINGS)[number];

/** A person role with its own details; the optional members are absent when empty. */
export interface OperatorPerson {
  readonly name: string;
  readonly address?: string;
  readonly email?: string;
  readonly phone?: string;
}

/** A role held by the owner: the owner's details are kept once and followed (R-32-21). */
export interface OperatorSameAsOwner {
  readonly sameAs: 'owner';
}

export type OperatorRole = OperatorPerson | OperatorSameAsOwner;

/**
 * `OperatorAdmin` of `GET/PUT /api/admin/operator` (92 "Data contract Site", R-32-21): every field, the internal
 * recipients and the mail transport included, so it is readable for `operator.read` and writable for `operator.write`
 * only. Optional text is `null` when empty; lists are never `null`.
 */
export interface OperatorAdmin {
  readonly legalName: string;
  readonly tradeName: string | null;
  readonly legalForm: string;
  readonly offering: string;
  readonly owner: OperatorPerson;
  readonly representatives: readonly OperatorRole[];
  readonly contactPerson: OperatorRole;
  readonly responsiblePerson: OperatorRole | null;
  readonly street: string;
  readonly houseNumber: string;
  readonly addressSuffix: string | null;
  readonly postalCode: string;
  readonly city: string;
  readonly region: string | null;
  /** ISO 3166-1 alpha-2, upper case. */
  readonly countryCode: string;
  readonly publicEmail: string;
  readonly publicPhone: string;
  readonly mobile: string | null;
  readonly whatsapp: string | null;
  readonly fax: string | null;
  /** An https URL. */
  readonly website: string | null;
  readonly contactRecipients: readonly string[];
  readonly systemRecipients: readonly string[];
  readonly moderationRecipients: readonly string[];
  readonly fromAddress: string;
  readonly bounceAddress: string;
  readonly publicReplyAddress: string;
  readonly registerCourt: string | null;
  readonly registerNumber: string | null;
  readonly vatId: string | null;
  readonly economicId: string | null;
  readonly supervisoryAuthority: string | null;
  readonly professionalInfo: string | null;
  readonly dpoName: string | null;
  readonly dpoEmail: string | null;
  readonly responsibleAddress: string | null;
  readonly hostingProvider: string;
  readonly hostingCountry: string;
  readonly developerCompany: string | null;
  readonly developerStreet: string | null;
  readonly developerPostalCode: string | null;
  readonly developerCity: string | null;
  readonly developerCountryCode: string | null;
  readonly developerPhone: string | null;
  readonly developerEmail: string | null;
  readonly developerUrl: string | null;
}

/** The top-level fields of `OperatorAdmin`, the names the rule matrix speaks of. */
export type OperatorField = keyof OperatorAdmin;

/** One rule of the matrix: it applies when every key of `when` holds one of its values. */
export interface OperatorRule {
  readonly when: Readonly<
    Partial<Record<'legalForm' | 'countryCode' | 'offering', readonly string[]>>
  >;
  /** Fields that must hold a value while the rule applies. */
  readonly require?: readonly OperatorField[];
  /** Fields that the public view may show while the rule applies (server side). */
  readonly release?: readonly OperatorField[];
}

/**
 * `GET /api/admin/operator/rules`: `config/operator-rules.yaml` as JSON. Required are `required` plus the `require` of
 * every applying rule; a person is filled with a name or `sameAs`, a list with one entry. A field in `conditional`
 * belongs to the form only while an applying rule requires or releases it. The server checks the same matrix on
 * `PUT`; the admin shows it as a hint only.
 */
export interface OperatorRules {
  readonly legalForms: readonly string[];
  readonly offerings: readonly string[];
  readonly required: readonly OperatorField[];
  readonly released: readonly OperatorField[];
  readonly conditional: readonly OperatorField[];
  readonly rules: readonly OperatorRule[];
}

/** `POST /api/admin/legal/preview` answers with the public projection of the draft and the rendered legal notice. */
export interface OperatorPreview {
  /** The draft through the same allowlist as `GET /api/operator`: never an internal field. */
  readonly operator: OperatorPublic;
  readonly legalNotice: LegalContent;
}

/**
 * The operator of the admin API (R-32-21, R-32-23): an abstract class, so it is the injection token as well. `save`
 * replaces the whole record and answers with what was stored; a 422 carries `violations` whose `field` is the dotted
 * path in the record (`registerCourt`, `owner.name`, `representatives.1.name`, `contactRecipients.0`). Failures are
 * `ApiError`s.
 */
export abstract class OperatorAdminApi {
  public abstract get(): Observable<OperatorAdmin>;
  public abstract rules(): Observable<OperatorRules>;
  public abstract save(operator: OperatorAdmin): Observable<OperatorAdmin>;
  public abstract preview(operator: OperatorAdmin, locale: Locale): Observable<OperatorPreview>;
}

@Injectable()
export class HttpOperatorAdminApi extends OperatorAdminApi {
  private readonly api = inject(ApiClient);

  public get(): Observable<OperatorAdmin> {
    return this.api.get<OperatorAdmin>('/api/admin/operator', {}, { cache: false });
  }

  public rules(): Observable<OperatorRules> {
    return this.api.get<OperatorRules>('/api/admin/operator/rules', {}, { cache: false });
  }

  public save(operator: OperatorAdmin): Observable<OperatorAdmin> {
    return this.api.put<OperatorAdmin>('/api/admin/operator', operator);
  }

  public preview(operator: OperatorAdmin, locale: Locale): Observable<OperatorPreview> {
    return this.api.post<OperatorPreview>('/api/admin/legal/preview', { locale, operator });
  }
}
