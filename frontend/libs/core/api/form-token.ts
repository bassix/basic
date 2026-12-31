/** The signed form token of `GET /api/forms/token` (R-95-11). */
export interface FormToken {
  /** Unix seconds of the first issuance; kept on a refresh, the minimum time counts from it. */
  readonly ts0: number;
  /** Unix seconds of this issuance; the token expires 2 hours after it. */
  readonly ts: number;
  readonly nonce: string;
  readonly sig: string;
}
