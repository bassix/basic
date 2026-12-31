# Form token

`GET /api/forms/token?form=contact[&ts0=&ts=&nonce=&sig=]` returns `{ ts0, ts, nonce, sig }` (R-95-11), valid for 2 hours, `no-store`, refusing unknown query parameters and answering refusals with a generic RFC 9457 problem plus a safe `code` (422). Rules, residual risks and the logging contract are in `docs/security.md`.
