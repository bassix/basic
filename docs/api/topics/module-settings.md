# Module settings

`GET /api/admin/modules/{id}/settings` returns the selected module's JSON object.
Newsletter requires `mail.accounts.read` and exposes live, read-only `blockedReason`, `held`
and `hasPublicList` (null without subscriber read access). Resume through the existing
`DELETE /api/admin/mail/newsletter-hold`, which asks for the password as the PUT below does.

`PUT` intentionally uses last-writer-wins. Each successful request replaces the
complete object, including unchanged keys, and returns it. A stale page can
overwrite another administrator's changes. Reload before editing a stale page.
There is no client version or `If-Match` precondition. The module schema map in
`backend/src/Kernel.php` is the authoritative list of settings owners.

Both operations use `no-store`. Use the
listed action prefix with `.read` for GET or `.write` for PUT. PUT requires JSON
and an allowed Origin. In a session restored by **Stay signed in** the server asks for the
password once more: PUT answers 403 `password_confirmation_required` until
`POST /api/login/confirm` has taken the password. An inactive or unsupported module returns 404.

| ID | Action prefix | Required members |
| --- | --- | --- |
| contact | settings.content | confirmation, notifyOperator, retentionDays |
| comments | settings.content | defaultOpen, customersOnly, notifyOperator |
| blog | settings.content | view (grid or list) |
| customers | settings.identity | registration (invitation, open or off), accountHeaderLink |
| statistics | settings.security | retentionDays, respectPrivacySignals |

Retention is an integer from 1 to 3650 days. All other fields without listed choices
are booleans. When changing `respectPrivacySignals` to false, also send
`confirmPrivacySignals: true` for that request only. Activation remains a module command.
Unknown keys return 422 `invalid_request`. Invalid or missing values return 422
`validation` with `violations` containing `field` and `code`. Site settings areas
continue to expose their existing subset of these values.
