# Private newsletter subscriber reads and downloads

`GET /api/admin/newsletter/subscribers` includes `name: string | null` in every item;
`GET /api/admin/newsletter/subscribers/{id}` and `GET /api/admin/newsletter/subscribers/{id}/export`
include the same field as `subscriber.name`. Synthetic examples are
`{"email":"alex@example.invalid","name":"Alex Example"}` and
`{"email":"unnamed@example.invalid","name":null}`. Names remain literal untrusted plain text in JSON;
there is no name search or sorting. List/detail require `newsletter.subscribers.read`, downloads require
`newsletter.export`, and all responses remain `no-store`.

`GET /api/admin/newsletter/export.csv` appends the optional-value `name` column after `lists`, preserving
the relative order of all existing columns. Null becomes an empty cell. Every cell uses the existing CSV
quoting and formula neutralisation: a leading `=`, `+`, `-` or `@` gets an apostrophe (for example,
`=Alex` becomes `'=Alex`). The Art. 15 export retains the literal value. Both exports remain attachments;
audit records contain counts, IDs and filters, never names. TAB, CR and formula prefixes behind Unicode
spacing, format or mark characters and LF are neutralised too. The list and block mutations return the
same nullable `subscriber.name` as the detail route, with their existing write permission.

`POST /api/admin/newsletter/imports` accepts an optional `name` column in both pending and
attested-confirmed modes, alongside the existing required `email` and optional `locale`, `list`,
`consented_at`, `source` and `evidence`. Omitting the column works as before; an empty or space-only
name is null for a new row. Names use the shared trimmed, NFC, 120-code-point rule. Controls in the
raw name cell (including quoted CR/LF, TAB or NUL) and excessive length skip the row before subscriber,
consent or mail preparation, with only its line number and fixed `invalid_name` reason in the report.
Names are never truncated or included in logs. Known and duplicate addresses keep their existing names.
Pending rows retain confirmation/waiting semantics; confirmed mode still needs attestation and per-row
`consented_at` and `source`, records imported consent and sends no confirmation mail.
Synthetic CSV: `email,name,locale\nalex@example.invalid,Alex Example,en\nunnamed@example.invalid,,en\n`.
On reimport, an export-added apostrophe stays literal: `'=Name` is stored as `'=Name`. No apostrophe
is stripped, because it may be part of the original name. It counts towards the bound, so a name of
120 characters protected by an export apostrophe is skipped until edited to fit.
Changed visual reference: the existing import dialog at `/admin/newsletter/subscribers`.
