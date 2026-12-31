# Security self-check

`bin/security-audit.sh` is a read-only self-check of Gitea, the runners and the secrets of this repository (#1038, epic #1039). It prints one `PASS`, `FAIL` or `SKIP` line per control and a summary. It changes no Gitea, runner or host setting and never prints a secret: only names, ids, counts and booleans leave the API responses (variable values are never read out of the JSON).

## Run it

```bash
GITEA_TOKEN_VAR=GITEA_TOKEN_CLAUDE bin/security-audit.sh                 # ordinary checks
bin/security-audit.sh --json audit-evidence.json                     # human-operated project checks, with a report
```

- The ordinary token comes from `GITEA_TOKEN_VAR` (default `GITEA_TOKEN`) in the environment or `.env`. Repository administration uses `GITEA_BOT_TOKEN` from the environment or `.env` ([setup guide, section 3](setup/git-gitea.md#3-branch-protection)). The script never asks for credentials. This full audit is run by the Product Owner session or the human; Codex and sub-agents never use the project token.
- Exit code: `0` when everything passes or is skipped, `1` on any `FAIL`, `2` on a usage error. A repository control that needs the project token and has none reports `SKIP`; with the token present, an unreadable answer is a `FAIL`, never a silent pass. Broader scope always reports `SKIP` with the reason "instance scope belongs to DevOps"; even an exported legacy instance credential does not activate it.
- `--json <file>` additionally writes `{generated_at, gitea, summary, controls[]}` (mode 0600) as evidence for the heartbeat or an audit. Keep the file out of Git.
- Targets come from the checkout: the own repository is `GITEA_OWNER`/`GITEA_REPO` (environment or `.env`), else the owner and name of the `origin` remote. `AUDIT_REPOS`, `AUDIT_RUNNER_REPO` and `AUDIT_PROTECTED_REPO` default to it; `AUDIT_ORGS` and `AUDIT_DEPLOY_LABELS` default to empty.
- Further authorised project repositories and deploy labels come from the environment or from the private, Git-ignored file `.security-audit.local` in the main checkout (`KEY=value` lines, read as data, the environment wins). `AUDIT_ORGS` names only the organisation checks left to DevOps; no organisation endpoint is called. The file also takes `AUDIT_DEPLOY_NAME_RE`. Example with neutral names:

  ```text
  AUDIT_REPOS="example-org/acme-shop example-org/acme-site"
  AUDIT_ORGS=example-org
  AUDIT_DEPLOY_LABELS=deploy-docker
  ```

| Token | Identity and reach | Owner |
|---|---|---|
| `GITEA_TOKEN*` | Ordinary author/review bot, no admin | Agents use their own identity |
| `GITEA_BOT_TOKEN` | `basic-bot`, repository admin on this project only; scopes `write:repository`, `read:organization`, `read:user` | Human; never agents |

Other repositories, users, organisations and global runners belong to DevOps.
The instance admin token is retired. Rename the old `.env` key `GITEA_ADMIN_TOKEN` to `GITEA_BOT_TOKEN` and use the project bot token from DevOps ([upgrade instructions](../UPGRADING.md#project-gitea-token-1989)). The old key is accepted with a warning for one release; these scripts keep repository scope.

## Controls

| Control | Token | PASS when |
|---|---|---|
| `repo-private:<repo>` | ordinary | the repository is private, or not visible to a valid token (so not public); `FAIL` with a rejected token, `SKIP` without one (an anonymous 404 proves nothing); `FAIL` if readable anonymously |
| `registration-disabled` | none | the sign-up page says registration is disabled |
| `runner-scope` | project | runners with each configured deploy label (`AUDIT_DEPLOY_LABELS`) appear in the own repository's registration list; `SKIP` without configured labels or a matching repository runner; does not prove absence at broader scope |
| `secrets-scope:repo:<repo>` | project | repository variables and secrets are readable; lists deploy names only, never values; does not prove absence at broader scope |
| `runner-scope:instance`, `secrets-scope:org:<org>`, `secrets-scope:instance` | none | always `SKIP`: instance scope belongs to DevOps |
| `deploy-keys-readonly:<repo>` | project | every deploy key is read-only |
| `branch-protection:develop` | project | status checks on, all required contexts present, at least one approval, stale approvals dismissed |
| `branch-protection:main` | project | status checks on, all required contexts present |
| `secret-scan` | none | `bin/check/secret-scan.sh` (gitleaks) finds nothing; `SKIP` without gitleaks |
| `local-file-modes` | none | `.env`, `.env.*` backups and `.accounts.json` of the main checkout have no group or other permission bits |

The audit uses the [required status checks](ci.md#required-status-checks) for each target branch.

## What needs a human

The script cannot see these; review them on the schedule of the access inventory (kept privately):

- Token rotation: age and scope of every project Gitea token, including `GITEA_BOT_TOKEN`, runner registration tokens and deploy keys; any credential that appeared in a transcript or chat is replaced. Instance credentials are managed by DevOps.
- Sudo users and SSH access on the deploy hosts; one deploy key and one host user per project ([CD](cd.md)).
- Collaborators and teams of each repository, and user-level (not organisation-level) Actions secrets, which no API shows to another user.
- Organisation and instance variables, secrets and global runner registrations where `SKIP` appears, `REQUIRE_SIGNIN_VIEW`, and the Gitea database password: ask DevOps.
- The runner host itself: which jobs a runner with Docker socket access can run is decided by its registration scope (the audit checks only the repository registration list) and by who may push workflows to that repository. DevOps verifies the broader scope.

A `FAIL` is fixed in Gitea or on the host by the operator; the script has no fix mode.
