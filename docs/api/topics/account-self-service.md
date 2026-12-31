# Account self-service (#1945)

The existing `GET/PATCH /api/me` continues to use the allowlist `displayName` (optional, at most 100), `locale` and
`localeChosen`. Staff choose any of the seven languages, because the admin speaks them all; an account without
`admin.access` only one that the website offers (422 `invalid` for `locale` otherwise, a stored one stays, #3014). Its
`version` is a details revision; submit it with a PATCH to receive `409 version_conflict` for stale
data. Omitting it preserves the existing language-switch API. Customer-only responses contain no staff profile or
admin permission. Devices, revocation, fresh-password confirmation and password change reuse the shipped endpoints.
Public `account-login` accepts the same boolean `remember` opt-in as `login` and uses the same cookie and lifetime.

`POST /api/me/email` accepts exactly `{newEmail, password}` and answers empty 202 for both a free and a taken address.
Wrong password is `422 validation` on `password`; the own address is `422 validation` on `newEmail`, code `own_address`.
The signed-in session selects the entry. A free address receives one 48-hour link; a taken address gets `account-exists`
under registration's existing address cooldown. The own account response never reveals a pending change.

`POST /api/account/email/{entry}/check` returns `{newEmail}` without changing
anything. `{entry}` is `admin` or `account` and must match the link. The explicit `POST /api/account/email/{entry}/confirm`
returns 204, changes the address and revokes other devices and sessions; it reissues the confirming session only when it
belongs to that account. Both POSTs need `{token, ts0, ts, nonce, sig}` from `GET /api/forms/token?form=email-change`.
Invalid links return neutral `410 link_invalid`. Staff retain these core operations with customers disabled; customer-only
accounts lose `me.email` and their links answer the same neutral 410 while the module is off. All
responses, including errors and HEAD, are `no-store`. No customer associations or address-based newsletter/contact data
are moved. The SQLite/MariaDB/PostgreSQL migration adds target and entry to the existing one-time-link record.
