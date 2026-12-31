# Protected public newsletter signup

`POST /api/newsletter/subscribe` accepts the existing form token, email and consent fields with an
optional nullable string `name`. Both an unnamed body (no `name` member) and a named body
(`"name": "  Élodie Example  "`) return the same `202 {"status":"accepted"}`. Null, empty and
Unicode space-only strings mean no name. New names are trimmed, normalized to NFC and limited to
120 Unicode code points, with a 1,024-byte input cap. They need a letter or digit and cannot contain
controls, line separators, private/unassigned code points or format characters, except U+200C/U+200D
between letters or marks. Wrong types, 121 characters or `"name":"Example\n"` return 422 `validation`
with the fixed violation `{"field":"name","code":"invalid"}`, never the submitted value.

Name validation runs after honeypot, token, minimum time and rate admission; quiet anti-spam exits
retain their neutral answer even for invalid names. Existing addresses keep their stored name on
every public retry, including pending, waiting and unsubscribed rows: omission and null never clear
it. Only the owner preference endpoint changes an existing name. The name survives capacity waiting
and confirmation, and enters neither the response, logs, confirmation mail payload nor consent evidence.
