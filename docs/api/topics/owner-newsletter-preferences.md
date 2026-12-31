# Owner newsletter preferences

`POST /api/newsletter/preferences/read` accepts only `{token}` and returns the owner's masked address,
nullable `name`, language and offered lists. Names are only returned for a valid preference token;
unknown links remain 404, expired links 410. Every response is `no-store`.
`POST /api/newsletter/preferences` accepts `{token, locale, lists, name?}`. Omission preserves the name;
null, empty or space-only clears it. Strings use the shared trimmed, NFC, 120-character single-line rule.
Wrong JSON types or invalid names return 422 with the fixed violation `{field: "name", code: "invalid"}`,
without echoing input. Name-only changes persist without rewriting earlier consent versions. Valid,
unknown and expired tokens retain the same 204 update response; blocked or unsubscribed rows cannot change.
The visible form is `/<lang>/newsletter/preferences/:token`; it reuses the signup field components.
The existing localized privacy pages (for example `/en/privacy` and `/de/datenschutz`) use the starter
templates; deployed legal revisions require editorial review. The component reference is the signup form
on `/<lang>/newsletter` (`bx-form-field` and `bx-input`, comfortable density).
