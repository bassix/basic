# Moderated blog comments

Comments belong to content model v4 and require Blog. The module is unavailable and off by default until
step 6 of issue #1968 is complete; an environment can make it available (see below). These steps deliver guest and customer comments, moderation, account
export and operator controls. Editing, guest export and erasure-ledger replay remain step 6.

## Making the module available

Comments is `available: false` in the starter manifest. Two routes make it available; neither switches it on.

- **A demo or acceptance environment (Dev, Stage, a local stack): the host key.** Set `APP_MODULES_AVAILABLE=comments`
  in that environment's `.env` (comma-separated module ids; empty by default). The php, worker and media-worker
  services receive it, and each container applies it when it builds its Symfony container, so a container start
  picks up a changed value. Allowed in production.
  - It can name only a module that the starter itself withholds (`available: false` in the starter manifest; today
    `comments` and `customer_account`, the customer area that is still being built). It refuses, with a message
    naming the key: a malformed id, an unknown id, a project module,
    a module the starter already makes available (a build-out decides that in `config/project/modules.yaml`, and its
    own `available: false` always stays) and a module that is on by default in this installation.
  - It only makes the module available. An administrator still switches it on. An earlier stored choice (Comments
    switched on before) returns as active when the module becomes available again, without a new confirmation.
- **A build-out: the repository manifest.** In the backend's `config/project/modules.yaml`:

  ```yaml
  modules:
    comments: { available: true, default: false }
  ```

  This file is baked into the image and every installation of the build-out inherits it. Rebuild the container
  or cache after changing it.

Either way the module's own gates stay in force: content model v4 (`APP_CONTENT_MODEL=v4`) and Blog active. This
is an opt-in to incomplete functionality, not a change to the starter default.

An administrator opens **Modules › Comments**, checks the privacy policy and confirms the
module switch. The one command is `PUT /api/admin/modules/comments` with
`{"active":true,"confirmed":true,"confirmPrivacy":true}`; it also requires `modules.write`, same origin and a fresh
password. Without `confirmed` the API answers 422 `confirmation_required`; without privacy confirmation it answers
422 as well. Unsupported activation (Blog off or v3) returns 409. A switch never runs a migration or deletes data.

## Walk on a deployed environment

1. In the host `.env` of the stack set `APP_CONTENT_MODEL=v4` and `APP_MODULES_AVAILABLE=comments`, then deploy
   (a container start is enough for the key; the content model needs the
   [rebuild procedure](operations.md#bring-an-environment-to-the-content-model-v4) when content exists).
2. Preview the load: run the command of step 3 without `--yes --force` and read what it would empty. `--fresh` empties
   the environment's database, media and mail store.
3. Load the set. `bin/demo.sh --set web-agency --fresh --environment dev --env-file "$HOME/services/<stack>/.env" --no-accounts --yes --force`
   verifies its backup before it deletes anything and prints the backup path; export that backup. `/api/site` then
   shows the set.
4. Provision the sign-ins: `--fresh --no-accounts` removed every account, so the administrator of the next step does not
   exist yet. On the operator machine run (the same command as step 5 of the
   [v4 rebuild](operations.md#bring-an-environment-to-the-content-model-v4); it needs `DOCKER_HOST` only for a remote stack):
   `bin/ensure-role-accounts.sh --environment dev --stack <stack> --runtime docker:<stack>_php --repair`. It registers the
   administrator, editorial and contact accounts in the operator machine's registry; sign in with the administrator it names.
   The helper runs on the operator machine and needs Node there (without it the answer is "node missing").
5. Sign in as an administrator, open **Modules**, switch on **Comments** and confirm the privacy text.
6. Customers comment only when **Customers › Settings › Customer registration** is **Open**; the default is
   **Invitation only**, and the sign-in page then has no "Create an account" link. The Customers module has to be on
   first: switch it on in **Modules** (see [customer accounts](customer-account.md)).
7. In a private window open **Create an account** on the sign-in page, register and confirm the address, open a
   published post and comment. The comment appears under **Comments** for moderation.

Load content explicitly through the existing Blog demo or v4 content-set loader
(see [demo content](runbooks/demo-import.md)). Each loader creates a conversation on every published demo post
in every published site language, including the newest post. The topic-specific texts live in
`fixtures/demo/comments/`, with varied reader names and Team replies. Dates fall between the post's
publication and the import. The newest post per language also gets two pending comments and one spam comment.
Repeated loads preserve those comments; no migration, seed or request creates demo comments. Loading creates
no notification or module activation. A content set of a project (receipt `project-…`) gets no invented comments,
because it is the content of a real site.

The Blog demo can add its missing listing alongside the text-only content-v4 development fixture;
existing pages and addresses stay intact, and an occupied Blog route still refuses the import.
During `app:fixtures`, only the import's SQL profiler collection is suspended: retaining every query and
backtrace otherwise exhausts debug-mode memory. Query collection resumes afterward, including after failure.

## Operator controls

- **Post settings:** Allow comments is saved with the editor Save and `page.write`. Existing approved comments
  stay public when a post is closed; submissions return 403. The count opens the filtered moderation list.
- **Comment settings** (**Comments › Settings**): `comments.defaultOpen` (true), `comments.customersOnly` (false) and
  `comments.notifyOperator` (true). The default affects newly created posts only. The customer audience is
  offered and effective only while Customers is active. Older clients may omit the three fields.
- **Moderation:** Pending, Approved, Spam, Trash and All; single approval is immediate, bulk and trash lifecycle actions ask.
  State conflicts retain the operator's draft. Team replies publish with the site name unless own name is chosen.
  Own-name attribution is offered only with a staff display name; a stale selection returns the explicit
  `display_name_required` field error. Moderation takes a writing transaction to avoid a SQLite read-lock
  upgrade against a mail worker. Busy fences/database writes return 503 `store_unavailable` with `Retry-After`,
  without an automatic retry.
  Customer attribution links to a registered customer detail route only with `customers.read`; otherwise it is plain text.
- **Dashboard:** Pending (attention badge) and Approved link to the matching moderation views.
- **Module off:** Public routes return 404. Staff retain their existing read/delete grants for privacy duties.

Pending visitor comments request `comment-notification` in the site's default language, with HTML and text
variants in all seven languages. Recipients are `moderationRecipients`, falling back to `contactRecipients`.
Only the post title, author name, first 500 characters and an admin link enter the notification. Guest e-mail
and account identifiers are absent. Spam, honeypots and duplicates send no mail. Exhausted outgoing/queue
capacity skips optional mail while retaining the comment; the ordinary worker still charges its budget atomically.
Visitor storage uses `MailAdmission::within()` under `comment_admission`, with the shared mail fence held
until the comment and any notification commit. Competing account/contact mail therefore cannot spend the same queue slot.

## Customer comments

With Customers active, guests get a Sign in link. Signed-in customers use `POST /api/account/comments`,
with the existing exact-Origin guard and `account.access`. The live account is checked under its account
lock before comment admission and mail admission. Client-provided identity and e-mail cannot change ownership;
no e-mail is stored. The stored account name wins over the submitted name. Without an account name, Name
is required and retained on this comment only. A comment keeps the name it was written under when the account
changes its name. Change name opens the localized My account details page.
Customers-only mode refuses the guest route with 403 and asks guests to sign in.

Your data includes `comments[]` through Identity's `AccountComments` port: post title, language, name, text,
creation time and a publication boolean. No moderation status or another person's text is exported.
Closing retains published comments. Permanent deletion through `SaveAccessChange::remove` detaches the
account and replaces its comment name with Former customer in the thread language, retaining text and state.
Customer administration uses that boundary too; its export includes the same comments allowlist.
Backup erasure replay remains step 6.

Submission and account erasure use the same database lock factory and `user-<id>` resource, including
native development with `LOCK_DSN=flock`. Submission rechecks the live account after acquiring that lock.

## Challenge integration

Contact and guest/customer comment forms share `FORM_CHALLENGE` from `@basic/api`. A build-out provides
its `FormChallenge.solve(form, token)` implementation alongside the backend `ChallengeVerifier` adapter.
It returns a fresh proof string for each POST (including a retry after token expiry), or `undefined` when
that form needs no proof. The form sends the string as `challenge`; a rejected or failed collection keeps
the draft. Collection receives only the form purpose and signed token, never the draft's personal data.
It runs after user submission in the browser, never during SSR; proofs are not saved in transfer state.
The starter's default collector returns no proof, matching its existing null verifier. No challenge UI
or third-party provider is installed by the starter (R-95-14).

## Privacy and verification

The starter privacy templates contain `<!-- section:comments -->`, shown only while Comments is active.
The renderer filters this alongside the existing newsletter/customer sections. It does not insert or overwrite
an operator's own privacy document. If your build-out supplies its own privacy text, add the comments processing
and retention section before enabling Comments, using the starter template's `<!-- section:comments -->` and
`<!-- /section:comments -->` markers as the model.
Guest e-mail stays until the operator deletes the comment; closing, spam
and trash do not erase it. No IP or IP hash is stored with a comment. Have the operator's legal adviser
check the policy and reporting duties.

[API contracts](api/README.md) describe admission and moderation. The Playwright journey in
`frontend/e2e/native/comments.spec.ts` covers activation/privacy, guest submission, approval, team reply,
post closing/reopening and module disabling, including keyboard, axe, light/dark and three viewport widths.
It also checks closure after a rejected send, reply borders/alignment, the no-JavaScript note and
empty-page recovery. Changing comment pages focuses the list heading. Closed submissions retain the
private in-memory draft, and normalization preserves emoji joiners and Persian non-joiners within words.
The customer continuation covers sign-in, a comment-only name, no e-mail, pending export, the stored-name
variant and return to the guest form. Run only on an isolated v4 stack with `E2E_COMMENTS=1`.

## Differences from the approved design, sections 3–6

- Section 4: customer attribution links use the shipped customer detail route with `customers.read`.
- Sections 4–5: text redaction, guest export and erasure-ledger replay await step 6; the starter module stays unavailable meanwhile.
- Section 5: spam-to-trash retention already exists as an early part of step 6; it deletes nothing, preserving the operator's retention decision.
- Section 5: optional notification capacity now shares mail admission through commit; the prior independent comment lock allowed queue oversubscription.
- Section 6: the customer journey is written; browser/SSR canaries, viewport/accessibility checks and three-engine verification still need the permitted QA stack.
