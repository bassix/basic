# Comments

`POST /api/account/comments` accepts the guest fields without e-mail, using the session and `account.access`.
The existing exact-Origin JSON guard applies. Signed-out requests return 401; staff without Customer return
403; either module off returns 404 before authentication. The live account supplies ownership and its stored
name; an unnamed account supplies a comment-only name. All visitor admission verdicts and limits are shared,
with 10/h per account replacing the address budget. No customer e-mail is retained. Responses are `no-store`.
`GET /api/account/export` adds owned `comments[]` with `{post,language,text,created,published}`; moderation
states are reduced to a boolean, never disclosed. Closing preserves publication; permanent account deletion
detaches comments and retains their text under the localized Former customer name.

`GET /api/comments?post=<uuid>&locale=en&comments=1` returns `{state,count,page,pages,items}`. Pages contain 20 top-level threads, oldest first; `count` includes visible replies. Each item exposes only `id`, `name`, `kind`, `createdAt`, `edited`, plain-text `message` and one level of `replies`. Pending, spam and trash are never returned, nor are replies of a hidden parent. The public response has an ETag, `public, max-age=60, no-cache` and `Vary: Accept` (with the global CORS `Origin` variation).

A positive page beyond `pages` returns 404, matching the public v4 post listing API. The website confirms
page one still exists before showing the existing link back to it. Missing/unpublished posts return 404. Staff reply attribution
without a display name returns 422 with `as: display_name_required`; moderation lock contention returns
503 `store_unavailable` and `Retry-After`, never an automatic retry.

`POST /api/comments/submissions` accepts guest JSON `{post,locale,parent?,name,email,message,hp,ts0,ts,nonce,sig,challenge?}` without restoring a session. Issue the token with `GET /api/forms/token?form=comment`. Admission runs honeypot → token/minimum 3 seconds → independent limits → 60-second duplicate → validation → heuristic → optional challenge. Limits are 10/h per client, 10/h per address and 120/h site-wide; limiter failures admit with a warning. A stored pending or spam row, honeypot, too-fast submission and duplicate all return the same 202 `{status:"accepted"}`. Invalid fields/parent/token return 422, closed/customer-only posts 403, exhausted limits 429 with `Retry-After`, and unpublished posts/languages, module off or v3 return 404. Writes and errors on this route are `no-store`.

The module is unavailable and off by default. Names allow 1–60 characters; messages 2–2,000. Text is NFC-normalized with control/format characters removed and at most two empty lines. No IP, IP hash or user agent is stored with a comment; guest addresses remain until operator deletion. The hourly task moves spam older than 30 days since its last state change to trash and erases nothing. Operator notifications and audience defaults are controlled in Content settings.

`GET /api/admin/comments` accepts `view`, `search`, `language`, `author`, `post`, `page` and `pageSize` and returns `items`, `total`, `page`, `pages` and filtered view counts. Detail at `/{id}` includes the thread and transition attribution. Both need `comments.read` and stay readable while the module is off. Admin reads and writes are `no-store`.

`POST /api/admin/comments/bulk` accepts `{action,items:[{id,status}]}`, including single actions. Each item commits independently under the comments lock; stale states return `state_conflict` without retry. Reversible actions require `comments.moderate`; permanent deletion requires `comments.delete`, a fresh password and trash state. Deleting a parent preserves its replies. `POST /api/admin/comments/{id}/replies` accepts `{message,status,as?:"site"|"own",approve?:boolean}`; a pending comment requires explicit approval. The reply attaches to the root, with the site name by default and the chosen staff display name otherwise. No address fallback is used. Replies on unavailable posts return `post_gone`; conflicts write nothing.

Comment preferences use `GET/PUT /api/admin/modules/comments/settings`. The legacy `/api/admin/settings/content` endpoint also accepts
`comments: {defaultOpen,customersOnly,notifyOperator}`; omitted fields retain their stored values.
The existing page editor accepts post-only `commentsOpen` on Save and returns it on read.
New post choices include `commentsDefaultOpen`. The module command requires
`confirmPrivacy: true` when activating Comments; unsupported activation uses the
[module-switch prerequisite codes](module-switches.md).
See [moderated comments](../../comments.md) for availability and privacy duties.
